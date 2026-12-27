use crate::accounts::found;
use crate::clock::now_iso;
use crate::error::{Result, invalid};
use crate::models::{Category, all, first};
use crate::validate;
use finance_core::categories::{
    Group, Kind, OTHER_EXPENSES, OTHER_INCOME, SYSTEM_CATEGORIES, TRANSFERS, unique_category_id,
};
use finance_core::text::fold;
use rusqlite::{Connection, params};
use serde::Serialize;

const PALETTE: [&str; 8] = ["#0ea5e9", "#f97316", "#a855f7", "#10b981", "#ec4899", "#f59e0b", "#6366f1", "#14b8a6"];

pub fn list(conn: &Connection) -> Result<Vec<Category>> {
    let sql = format!("SELECT {} FROM categories c ORDER BY c.sort_order, c.name", Category::columns("c"));
    all(conn, &sql, [], |r| Category::read(r, 0))
}

/// Whether the user created or edited any category.
pub fn customized(conn: &Connection) -> Result<bool> {
    Ok(list(conn)?.iter().any(|c| {
        let original = SYSTEM_CATEGORIES.iter().find(|o| o.id == c.id);
        original.is_none_or(|o| c.name != o.name || c.group != o.group || c.color != o.color)
    }))
}

pub fn get(conn: &Connection, id: &str) -> Result<Option<Category>> {
    let sql = format!("SELECT {} FROM categories c WHERE c.id = ?1", Category::columns("c"));
    first(conn, &sql, [id], |r| Category::read(r, 0))
}

pub fn must_exist(conn: &Connection, id: &str) -> Result<Category> {
    get(conn, id)?.map_or_else(|| invalid("Categoria não encontrada."), Ok)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryUsage {
    #[serde(flatten)]
    pub category: Category,
    pub transaction_count: i64,
}

pub fn list_with_usage(conn: &Connection) -> Result<Vec<CategoryUsage>> {
    let sql = format!(
        "SELECT {}, (SELECT count(*) FROM transactions t WHERE t.category_id = c.id)
         FROM categories c ORDER BY c.sort_order, c.name",
        Category::columns("c")
    );
    all(conn, &sql, [], |r| {
        Ok(CategoryUsage { category: Category::read(r, 0)?, transaction_count: r.get(Category::WIDTH)? })
    })
}

#[derive(Debug, PartialEq, Eq)]
pub struct Created {
    pub id: String,
    /// False when a category with the same name (ignoring case and accents) already existed.
    pub created: bool,
}

pub fn create(conn: &Connection, name: &str, group: Group, color: Option<&str>) -> Result<Created> {
    let name = validate::required(name, 60, "o nome da categoria")?;
    let existing = list(conn)?;
    if let Some(same) = existing.iter().find(|c| fold(&c.name) == fold(&name)) {
        return Ok(Created { id: same.id.clone(), created: false });
    }
    let color = color.map_or(Ok(PALETTE[existing.len() % PALETTE.len()]), validate::color)?;
    let id = unique_category_id(&name, &existing.iter().map(|c| c.id.clone()).collect());
    let order = existing.iter().map(|c| c.sort_order).max().unwrap_or(0) + 1;
    conn.execute(
        r#"INSERT INTO categories (id, name, kind, "group", icon, color, sort_order, is_system)
           VALUES (?1, ?2, ?3, ?4, 'tag', ?5, ?6, 0)"#,
        params![id, name, group.kind().as_str(), group.as_str(), color, order],
    )?;
    Ok(Created { id, created: true })
}

/// Rename, recolor or regroup. A system category moves only between groups of the same kind,
/// because the cash-flow math (income, expense, transfer) depends on it.
pub fn update(
    conn: &Connection,
    id: &str,
    name: Option<&str>,
    group: Option<Group>,
    color: Option<&str>,
) -> Result<()> {
    let current = must_exist(conn, id)?;
    let name = name.map_or(Ok(current.name), |n| validate::required(n, 60, "o nome da categoria"))?;
    let color = color.map_or(Ok(current.color.as_str()), validate::color)?;
    let group = group.unwrap_or(current.group);
    if current.is_system && group.kind() != current.kind {
        return invalid(
            "Categorias padrão só mudam de grupo dentro do mesmo tipo (despesa, receita ou transferência).",
        );
    }
    conn.execute(
        r#"UPDATE categories SET name = ?2, "group" = ?3, kind = ?4, color = ?5 WHERE id = ?1"#,
        params![id, name, group.as_str(), group.kind().as_str(), color],
    )?;
    Ok(())
}

/// Deletes a user category. Its transactions go back to the review inbox under the default
/// category; rules and budgets that point to it go with it.
pub fn delete(conn: &Connection, id: &str) -> Result<()> {
    let current = must_exist(conn, id)?;
    if current.is_system {
        return invalid("Categorias padrão não podem ser excluídas — renomeie ou mude o grupo.");
    }
    let fallback = match current.kind {
        Kind::Income => OTHER_INCOME,
        Kind::Transfer => TRANSFERS,
        Kind::Expense => OTHER_EXPENSES,
    };
    conn.execute(
        "UPDATE transactions SET category_id = ?2, category_source = 'default', needs_review = 1, updated_at = ?3
         WHERE category_id = ?1",
        params![id, fallback, now_iso()],
    )?;
    found(conn.execute("DELETE FROM categories WHERE id = ?1 AND is_system = 0", [id])?, "Categoria não encontrada.")
}

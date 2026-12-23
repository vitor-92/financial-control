//! "Which accounts am I looking at?", serialized as a short key:
//! `all`, `manual`, `conn:<connection id>` or `acc:<account id>`.

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Scope {
    All,
    Manual,
    Connection(String),
    Account(String),
}

fn is_id(id: &str) -> bool {
    (1..=100).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

impl Scope {
    /// Anything unknown or malformed is the consolidated view.
    pub fn parse(raw: &str) -> Self {
        match raw.trim().split_once(':') {
            Some(("conn", id)) if is_id(id) => Self::Connection(id.to_owned()),
            Some(("acc", id)) if is_id(id) => Self::Account(id.to_owned()),
            None if raw.trim() == "manual" => Self::Manual,
            _ => Self::All,
        }
    }

    pub fn key(&self) -> String {
        match self {
            Self::All => "all".into(),
            Self::Manual => "manual".into(),
            Self::Connection(id) => format!("conn:{id}"),
            Self::Account(id) => format!("acc:{id}"),
        }
    }
}

/// Narrows a scope by an explicit account filter; `None` = no restriction. Never widens.
pub fn intersect_accounts(scope: Option<&[String]>, filter: Option<&str>) -> Option<Vec<String>> {
    let Some(filter) = filter.filter(|f| !f.is_empty()) else {
        return scope.map(<[String]>::to_vec);
    };
    let allowed = scope.is_none_or(|ids| ids.iter().any(|id| id == filter));
    Some(if allowed { vec![filter.to_owned()] } else { Vec::new() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_every_kind() {
        for key in ["all", "manual", "conn:9f1c-item", "acc:acc_1"] {
            assert_eq!(Scope::parse(key).key(), key);
        }
    }

    #[test]
    fn malformed_keys_fall_back_to_all() {
        let long = format!("acc:{}", "x".repeat(101));
        for raw in ["", "everything", "conn:", "acc:", "conn:a b", "acc:x;drop", "manual:x", &long] {
            assert_eq!(Scope::parse(raw), Scope::All, "{raw}");
        }
    }

    #[test]
    fn a_filter_never_widens_the_scope() {
        let scope = ["a".to_owned(), "b".to_owned()];
        assert_eq!(intersect_accounts(None, None), None);
        assert_eq!(intersect_accounts(Some(&scope), None).unwrap(), scope);
        assert_eq!(intersect_accounts(None, Some("a")).unwrap(), ["a"]);
        assert_eq!(intersect_accounts(Some(&scope), Some("b")).unwrap(), ["b"]);
        assert!(intersect_accounts(Some(&scope), Some("z")).unwrap().is_empty());
    }
}

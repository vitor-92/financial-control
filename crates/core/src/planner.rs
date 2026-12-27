//! Savings planner: 50/30/20 split, emergency reserve and "seguro para gastar".

use crate::categories::Group;
use crate::money::{Cents, round_half_up};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct SplitTarget {
    pub essencial: f64,
    pub estilo: f64,
    pub financeiro: f64,
}

pub const DEFAULT_SPLIT: SplitTarget = SplitTarget { essencial: 0.5, estilo: 0.3, financeiro: 0.2 };

/// Monthly spending per bucket, positive.
#[derive(Debug, Clone, Copy, Default)]
pub struct GroupSpending {
    pub essencial: Cents,
    pub estilo: Cents,
    pub financeiro: Cents,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitLine {
    pub group: Group,
    pub target_ratio: f64,
    pub actual_ratio: f64,
    pub target_cents: Cents,
    pub actual_cents: Cents,
    /// Positive = above the target.
    pub delta_cents: Cents,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitAnalysis {
    /// Needs, wants, savings. Savings include what was left over, so the lines add up to the income.
    pub lines: [SplitLine; 3],
    /// Income not spent on any group (negative = overspent).
    pub unallocated_cents: Cents,
    pub insights: Vec<String>,
}

fn percent(ratio: f64) -> String {
    format!("{}%", round_half_up(ratio * 100.0))
}

pub fn analyze_split(monthly_income: Cents, spent: GroupSpending, target: SplitTarget) -> SplitAnalysis {
    let income = monthly_income.max(0);
    let [needs, wants, savings] = [spent.essencial, spent.estilo, spent.financeiro].map(|v| v.max(0));
    let unallocated = income - needs - wants - savings;
    let line = |group, target_ratio: f64, actual: Cents| {
        let target_cents = round_half_up(income as f64 * target_ratio);
        SplitLine {
            group,
            target_ratio,
            actual_ratio: if income > 0 { actual as f64 / income as f64 } else { 0.0 },
            target_cents,
            actual_cents: actual,
            delta_cents: actual - target_cents,
        }
    };
    let lines = [
        line(Group::Essencial, target.essencial, needs),
        line(Group::Estilo, target.estilo, wants),
        line(Group::Financeiro, target.financeiro, savings + unallocated.max(0)),
    ];

    let mut insights = Vec::new();
    let [needs, wants, savings] = &lines;
    if income == 0 {
        insights.push(
            "Sem renda identificada no período — categorize suas entradas para destravar o planejamento.".to_owned(),
        );
    } else {
        if needs.delta_cents > 0 {
            insights.push(format!(
                "Gastos essenciais estão {} da renda (meta {}). Revise moradia, contas e transporte.",
                percent(needs.actual_ratio),
                percent(needs.target_ratio)
            ));
        }
        if wants.delta_cents > 0 {
            insights.push(format!(
                "Estilo de vida consome {} da renda — {} pontos acima da meta.",
                percent(wants.actual_ratio),
                round_half_up((wants.actual_ratio - wants.target_ratio) * 100.0)
            ));
        }
        insights.push(if unallocated < 0 {
            format!(
                "Os gastos passaram da renda em {}: o mês fecha no vermelho.",
                percent(-unallocated as f64 / income as f64)
            )
        } else if savings.delta_cents < 0 {
            format!(
                "Sobram {} da renda para poupança e dívidas; a meta é {}.",
                percent(savings.actual_ratio),
                percent(savings.target_ratio)
            )
        } else {
            format!("Ótimo: {} da renda vão para poupança e dívidas.", percent(savings.actual_ratio))
        });
    }
    SplitAnalysis { lines, unallocated_cents: unallocated, insights }
}

pub const RESERVE_MONTHS: Cents = 6;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reserve {
    pub monthly_base_cents: Cents,
    pub target_cents: Cents,
}

/// Six months of what the household needs to run. Essential spending always exists; detected
/// recurring bills only raise the base when they are higher.
pub fn emergency_reserve(essential_monthly: Cents, fixed_monthly: Cents) -> Reserve {
    let base = essential_monthly.max(fixed_monthly).max(0);
    Reserve { monthly_base_cents: base, target_cents: base * RESERVE_MONTHS }
}

#[derive(Debug, Clone, Copy)]
pub struct SafeToSpendInput {
    pub expected_income_cents: Cents,
    pub received_income_cents: Cents,
    pub spent_cents: Cents,
    /// Recurring bills still due this month.
    pub upcoming_bills_cents: Cents,
    pub planned_savings_cents: Cents,
}

#[derive(Debug, Clone, Serialize)]
pub struct BreakdownLine {
    pub label: &'static str,
    pub cents: Cents,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SafeToSpend {
    pub safe_to_spend_cents: Cents,
    pub income_basis_cents: Cents,
    pub breakdown: [BreakdownLine; 4],
}

pub fn safe_to_spend(input: SafeToSpendInput) -> SafeToSpend {
    let received = input.received_income_cents >= input.expected_income_cents;
    let basis = input.expected_income_cents.max(input.received_income_cents);
    let breakdown = [
        BreakdownLine { label: if received { "Renda recebida" } else { "Renda esperada" }, cents: basis },
        BreakdownLine { label: "Já gasto", cents: -input.spent_cents },
        BreakdownLine { label: "Contas a vencer", cents: -input.upcoming_bills_cents },
        BreakdownLine { label: "Reservado para metas", cents: -input.planned_savings_cents },
    ];
    SafeToSpend {
        safe_to_spend_cents: breakdown.iter().map(|line| line.cents).sum(),
        income_basis_cents: basis,
        breakdown,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn split(income: Cents, essencial: Cents, estilo: Cents, financeiro: Cents) -> SplitAnalysis {
        analyze_split(income, GroupSpending { essencial, estilo, financeiro }, DEFAULT_SPLIT)
    }

    #[test]
    fn compares_actual_with_target() {
        let a = split(10_000_00, 6_000_00, 2_000_00, 500_00);
        assert_eq!((a.lines[0].delta_cents, a.unallocated_cents), (1_000_00, 1_500_00));
        assert!(a.insights[0].contains("essenciais"));
    }

    #[test]
    fn lines_add_up_to_the_income() {
        let a = split(22_961_89, 5_952_40, 12_858_22, 2_453_93);
        assert_eq!(a.lines.iter().map(|l| l.actual_cents).sum::<Cents>(), 22_961_89);
        assert_eq!(a.lines.each_ref().map(|l| round_half_up(l.actual_ratio * 100.0)), [26, 56, 18]);
        let text = a.insights.join(" ");
        assert!(text.contains("26 pontos acima") && text.contains("Sobram 18%"), "{text}");
    }

    #[test]
    fn says_when_spending_exceeds_income() {
        let a = split(1_000_00, 800_00, 400_00, 0);
        assert_eq!(a.unallocated_cents, -200_00);
        assert!(a.insights.join(" ").contains("vermelho"));
    }

    #[test]
    fn zero_income_does_not_divide() {
        let a = split(0, 100, 0, 0);
        assert!(a.insights[0].contains("Sem renda"));
        assert_eq!(a.lines[0].actual_ratio, 0.0);
    }

    #[test]
    fn reserve_uses_the_highest_base() {
        assert_eq!(emergency_reserve(5_952_40, 0), Reserve { monthly_base_cents: 5_952_40, target_cents: 35_714_40 });
        assert_eq!(emergency_reserve(1_000_00, 2_000_00).target_cents, 12_000_00);
        assert_eq!(emergency_reserve(-5, 0).target_cents, 0);
    }

    #[test]
    fn safe_to_spend_subtracts_commitments() {
        let s = safe_to_spend(SafeToSpendInput {
            expected_income_cents: 8_000_00,
            received_income_cents: 8_200_00,
            spent_cents: 3_000_00,
            upcoming_bills_cents: 1_200_00,
            planned_savings_cents: 1_000_00,
        });
        assert_eq!((s.safe_to_spend_cents, s.income_basis_cents), (3_000_00, 8_200_00));
        assert_eq!(s.breakdown[0].label, "Renda recebida");
    }
}

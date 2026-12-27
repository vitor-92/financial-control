//! `finance-mcp`: the MCP server alone, for development. The installed app does the same with
//! `Financas.exe --mcp`.

fn main() {
    if let Err(error) = finance_mcp::run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}

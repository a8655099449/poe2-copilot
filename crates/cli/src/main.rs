use std::process::ExitCode;

use poe2_cli::{run_cli, RunCliOptions, StdIo};

#[tokio::main]
async fn main() -> ExitCode {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    let mut io = StdIo;
    let code = run_cli(&argv, RunCliOptions::default(), &mut io).await;
    ExitCode::from(code)
}

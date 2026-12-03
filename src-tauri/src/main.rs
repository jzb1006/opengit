#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod git;
mod log;
mod status;
#[cfg(test)]
mod tests;
mod app;
fn main() { app::run(); }

use crate::autostart::OpenAs;
use anyhow::Result;
use std::path::{Path, PathBuf};

pub fn folder() -> Option<PathBuf> {
    None
}

pub fn read(_: &Path) -> Option<OpenAs> {
    None
}

pub fn write(_: &Path, _: &Path, _: Option<OpenAs>) -> Result<()> {
    Ok(())
}

pub fn program() -> Result<PathBuf> {
    Ok(std::env::current_exe()?)
}

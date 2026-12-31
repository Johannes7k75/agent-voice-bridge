//! Puts the icon into the Windows program, where the taskbar and the Explorer look for it.

fn main() -> std::io::Result<()> {
    println!("cargo::rerun-if-changed=assets/icon/app.ico");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        winresource::WindowsResource::new()
            .set_icon("assets/icon/app.ico")
            .set("ProductName", "Agent Voice Bridge")
            .set("FileDescription", "Agent Voice Bridge")
            .compile()?;
    }
    Ok(())
}

//! With the tray, the program often runs without a window. Starting it again then shows the window
//! of the running one instead of a second icon.

use async_channel::{Receiver, unbounded};

pub enum Instance {
    /// Receives a message whenever the program is started again.
    First(Receiver<()>),
    Other,
}

/// `show`: whether an already running program opens its window.
#[cfg(unix)]
pub fn claim(show: bool) -> Instance {
    let folder = std::env::var_os("XDG_RUNTIME_DIR").map(std::path::PathBuf::from);
    match folder {
        Some(folder) => claim_at(&folder.join("dot-voice-bridge-app.sock"), show),
        None => Instance::First(unbounded().1),
    }
}

#[cfg(windows)]
pub fn claim(show: bool) -> Instance {
    claim_named("dot-voice-bridge-app", show)
}

/// A named event of Windows exists as long as a program holds it, so a crash leaves nothing behind.
#[cfg(windows)]
fn claim_named(name: &str, show: bool) -> Instance {
    use std::os::windows::io::{AsRawHandle as _, FromRawHandle as _, OwnedHandle};
    use windows::Win32::Foundation::{ERROR_ALREADY_EXISTS, GetLastError, HANDLE, WAIT_OBJECT_0};
    use windows::Win32::System::Threading::{
        CreateEventW, INFINITE, SetEvent, WaitForSingleObject,
    };
    use windows::Win32::UI::WindowsAndMessaging::{ASFW_ANY, AllowSetForegroundWindow};
    use windows::core::HSTRING;

    let (sender, receiver) = unbounded();
    let name = HSTRING::from(format!(r"Local\{name}"));
    // SAFETY: the name outlives the call, and nobody else owns the new handle.
    let (event, exists) = unsafe {
        let Ok(event) = CreateEventW(None, false, false, &name) else {
            return Instance::First(receiver);
        };
        let exists = GetLastError() == ERROR_ALREADY_EXISTS;
        (OwnedHandle::from_raw_handle(event.0), exists)
    };
    if exists {
        if show {
            // SAFETY: the handle is open. Without the permission, the window would stay behind others.
            unsafe {
                let _ = AllowSetForegroundWindow(ASFW_ANY);
                let _ = SetEvent(HANDLE(event.as_raw_handle()));
            }
        }
        return Instance::Other;
    }
    std::thread::spawn(move || {
        // SAFETY: the thread owns the handle, so it stays open while waiting.
        while unsafe { WaitForSingleObject(HANDLE(event.as_raw_handle()), INFINITE) }
            == WAIT_OBJECT_0
        {
            let _ = sender.try_send(());
        }
    });
    Instance::First(receiver)
}

#[cfg(not(any(unix, windows)))]
pub fn claim(_: bool) -> Instance {
    Instance::First(unbounded().1)
}

#[cfg(unix)]
fn claim_at(path: &std::path::Path, show: bool) -> Instance {
    use std::io::{Read as _, Write as _};
    use std::os::unix::net::{UnixListener, UnixStream};

    if let Ok(mut other) = UnixStream::connect(path) {
        if show {
            let _ = other.write_all(b"show");
        }
        return Instance::Other;
    }
    // Nobody answers, so this is left over from a crash.
    let _ = std::fs::remove_file(path);
    let (sender, receiver) = unbounded();
    if let Ok(listener) = UnixListener::bind(path) {
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(1)));
                let mut request = [0; 4];
                if stream.read_exact(&mut request).is_ok() && &request == b"show" {
                    let _ = sender.try_send(());
                }
            }
        });
    }
    Instance::First(receiver)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn a_second_start_only_calls_the_first_one() {
        let name = format!("dvb-test-{}", std::process::id());
        let Instance::First(calls) = claim_named(&name, true) else {
            panic!("nobody else is running");
        };
        assert!(matches!(claim_named(&name, false), Instance::Other));
        assert!(calls.is_empty());
        assert!(matches!(claim_named(&name, true), Instance::Other));
        assert_eq!(calls.recv_blocking(), Ok(()));
    }

    #[cfg(unix)]
    #[test]
    fn a_second_start_only_calls_the_first_one() {
        let path = std::env::temp_dir().join(format!("dvb-{}.sock", std::process::id()));
        std::fs::write(&path, "left over").unwrap();
        let Instance::First(calls) = claim_at(&path, true) else {
            panic!("nobody else is running");
        };
        assert!(matches!(claim_at(&path, false), Instance::Other));
        assert!(matches!(claim_at(&path, true), Instance::Other));
        assert_eq!(calls.recv_blocking(), Ok(()));
        assert!(calls.is_empty());
        std::fs::remove_file(&path).unwrap();
    }
}

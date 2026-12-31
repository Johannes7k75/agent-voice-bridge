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

#[cfg(not(unix))]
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

#[cfg(all(test, unix))]
mod tests {
    use super::*;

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

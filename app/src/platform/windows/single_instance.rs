use crate::single_instance::Instance;
use async_channel::unbounded;
use std::os::windows::io::{AsRawHandle as _, FromRawHandle as _, OwnedHandle};
use windows::Win32::Foundation::{ERROR_ALREADY_EXISTS, GetLastError, HANDLE, WAIT_OBJECT_0};
use windows::Win32::System::Threading::{CreateEventW, INFINITE, SetEvent, WaitForSingleObject};
use windows::Win32::UI::WindowsAndMessaging::{ASFW_ANY, AllowSetForegroundWindow};
use windows::core::HSTRING;

pub fn claim(show: bool) -> Instance {
    claim_named("dot-voice-bridge-app", show)
}

/// A named event of Windows exists as long as a program holds it, so a crash leaves nothing behind.
fn claim_named(name: &str, show: bool) -> Instance {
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

#[cfg(test)]
mod tests {
    use super::*;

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
}

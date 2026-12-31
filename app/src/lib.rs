//! A small window that starts, stops and shows the bridge. It has no audio or Discord code of its
//! own: it runs the same commands as the terminal and reads their events.

pub mod assets;
pub mod bridge_event;
pub mod bridge_process;
pub mod locations;
pub mod mode;
pub mod remote;
pub mod session;
pub mod turns;
pub mod window;

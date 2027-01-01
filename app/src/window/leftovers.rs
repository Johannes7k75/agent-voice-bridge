//! Offers to undo the audio changes of a session that could not clean up, for example because it
//! was killed. Starting a call does the same without asking. Linux only.

use super::*;
use serde::Deserialize;
use std::process::Command;

/// What the project's own command answers.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct Leftovers {
    pub found: u32,
    /// Another bridge is running, so nothing may be changed now.
    pub busy: bool,
    pub repaired: bool,
    pub problem: Option<String>,
}

/// Looks for leftovers and, with `true`, undoes them. Tests put a harmless one here.
pub type CheckLeftovers = fn(bool) -> Result<Leftovers>;

pub(super) fn check_leftovers(repair: bool) -> Result<Leftovers> {
    let platform = platform::current();
    if !platform.capabilities().app_routing_supported {
        return Ok(Leftovers::default());
    }
    let project = locations::project_folder()?;
    let mut command = Command::new(locations::bun()?);
    command.arg(project.join("src/commands/audio-leftovers.ts"));
    if repair {
        command.arg("--repair");
    }
    command.current_dir(&project);
    platform.configure_background_command(&mut command);
    let output = command.output()?;
    // A failed repair says why in the same form.
    Ok(serde_json::from_slice(&output.stdout)?)
}

impl BridgeWindow {
    pub(super) fn look_for_leftovers(&mut self, repair: bool, cx: &mut Context<Self>) {
        let check = self.check_leftovers;
        self.is_repairing = repair;
        self._leftovers = cx.spawn(async move |view, cx| {
            let result = cx
                .background_executor()
                .spawn(async move { check(repair) })
                .await;
            let _ = view.update(cx, |view, cx| view.show_leftovers(repair, result, cx));
        });
        cx.notify();
    }

    fn show_leftovers(&mut self, repair: bool, result: Result<Leftovers>, cx: &mut Context<Self>) {
        self.is_repairing = false;
        // Without an answer to a mere check, there is nothing to tell. Starting a call checks again.
        let answer = match result {
            Ok(answer) => answer,
            Err(_) if !repair => return,
            Err(error) => Leftovers {
                found: self.leftovers.found,
                problem: Some(format!("{error:#}")),
                ..Leftovers::default()
            },
        };
        if repair {
            if let Some(problem) = &answer.problem {
                self.session.record(Level::Error, problem);
            } else if answer.repaired {
                let text = t("leftovers.restored");
                self.session.record(Level::Info, text);
            }
        }
        self.leftovers = if answer.repaired {
            Leftovers::default()
        } else {
            answer
        };
        cx.notify();
    }

    pub(super) fn render_leftovers(&self, cx: &mut Context<Self>) -> Option<Div> {
        if self.leftovers.found == 0 || self.leftovers.busy || self.session.is_running() {
            return None;
        }
        let warning = cx.theme().warning;
        let text = t("leftovers.found");
        Some(
            h_flex()
                .flex_none()
                .gap_3()
                .p_3()
                .rounded_md()
                .border_1()
                .border_color(warning)
                .child(div().flex_1().min_w_0().child(text))
                .child(
                    Button::new("repair-leftovers")
                        .small()
                        .label(t("leftovers.restore"))
                        .loading(self.is_repairing)
                        .on_click(cx.listener(|view, _, _, cx| view.look_for_leftovers(true, cx))),
                ),
        )
    }
}

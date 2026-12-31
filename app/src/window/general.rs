//! Settings that belong to the program, not to a bot.

use super::background::TrayAction;
use super::*;

impl BridgeWindow {
    pub(super) fn render_general_tab(&self, cx: &mut Context<Self>) -> Div {
        let chosen = Language::resolve(self.draft_config.language.as_deref());
        let index = Language::ALL
            .iter()
            .position(|language| *language == chosen);
        let language = profile_field(
            t("Language"),
            choice(
                TabBar::new("language")
                    .segmented()
                    .selected_index(index.unwrap_or_default())
                    .children(Language::ALL.map(|language| Tab::new().label(language.name())))
                    .on_click(cx.listener(|view, index: &usize, _, cx| {
                        let language = Language::ALL.get(*index).map(|language| language.code());
                        view.draft_config.language = language.map(str::to_string);
                        cx.notify();
                    })),
            ),
            cx,
        );
        let window = card(cx)
            .child(language)
            .child(self.render_title_bar_choice(cx));
        let content = v_flex().gap_4().child(window);
        if !crate::tray::IS_SUPPORTED {
            return content;
        }
        content
            .child(self.render_autostart_card(cx))
            .child(self.render_tray_card(cx))
    }

    fn render_autostart_card(&self, cx: &mut Context<Self>) -> Div {
        let choices = [
            None,
            Some(OpenAs::Window),
            Some(OpenAs::Minimized),
            Some(OpenAs::Tray),
        ];
        let names = [t("Off"), t("Window"), t("Minimized"), t("Tray")];
        let index = choices
            .iter()
            .position(|choice| *choice == self.draft_autostart);
        let without_tray =
            self.draft_autostart == Some(OpenAs::Tray) && self.draft_config.hide_tray_icon;
        let explanation = match self.draft_autostart {
            None => t("The app only opens when you start it."),
            Some(OpenAs::Window) => t("The window opens when you log in."),
            Some(OpenAs::Minimized) => t("After login, the window waits in the taskbar."),
            Some(OpenAs::Tray) if without_tray => {
                t("Without the tray icon, the window waits in the taskbar instead.")
            }
            Some(OpenAs::Tray) => t("After login, only the tray icon appears."),
        };
        let tabs = TabBar::new("autostart")
            .segmented()
            .selected_index(index.unwrap_or_default())
            .children(names.map(|name| Tab::new().label(name)))
            .on_click(cx.listener(move |view, index: &usize, _, cx| {
                view.draft_autostart = choices.get(*index).copied().flatten();
                cx.notify();
            }));
        card(cx)
            .child(title(t("Autostart")))
            .child(profile_field(t("At login"), choice(tabs), cx))
            .child(note(explanation, cx))
    }

    fn render_tray_card(&self, cx: &mut Context<Self>) -> Div {
        let config = &self.draft_config;
        let shows_icon = !config.hide_tray_icon;
        let icon = Switch::new("tray-icon")
            .small()
            .checked(shows_icon)
            .label(t("Show an icon in the tray"))
            .on_click(cx.listener(|view, is_on: &bool, _, cx| {
                view.draft_config.hide_tray_icon = !is_on;
                cx.notify();
            }));
        let content = card(cx).child(title(t("Tray"))).child(icon);
        if !shows_icon {
            return content;
        }
        let explanation = if config.close_to_tray {
            t("X only closes the window. A running call goes on. To quit, right-click the icon.")
        } else {
            t("X ends a running call and quits the app.")
        };
        content
            .child(
                Switch::new("close-to-tray")
                    .small()
                    .checked(config.close_to_tray)
                    .label(t("Closing the window keeps the app in the tray"))
                    .on_click(cx.listener(|view, is_on: &bool, _, cx| {
                        view.draft_config.close_to_tray = *is_on;
                        cx.notify();
                    })),
            )
            .child(note(explanation, cx))
            .child(action_choice(
                "tray-click",
                t("Click"),
                TrayAction::for_click(config),
                |config, action| config.tray_click = Some(action),
                cx,
            ))
            .child(action_choice(
                "tray-double-click",
                t("Double click"),
                TrayAction::for_double_click(config),
                |config, action| config.tray_double_click = Some(action),
                cx,
            ))
            .child(note(
                t("Mute: the assistant cannot hear anyone. Window: opens or closes it."),
                cx,
            ))
    }

    /// Leaves the file alone unless the choice has changed.
    pub(super) fn save_autostart(&self) -> Result<()> {
        match &self.autostart_folder {
            Some(folder) if autostart::read(folder) != self.draft_autostart => {
                autostart::write(folder, &autostart::program()?, self.draft_autostart)
            }
            _ => Ok(()),
        }
    }
}

fn action_choice(
    id: &'static str,
    label: &'static str,
    chosen: TrayAction,
    set: fn(&mut AppConfig, String),
    cx: &mut Context<BridgeWindow>,
) -> Div {
    let index = TrayAction::ALL.iter().position(|action| *action == chosen);
    let tabs = TabBar::new(id)
        .segmented()
        .selected_index(index.unwrap_or_default())
        .children([t("Mute"), t("Window"), t("Nothing")].map(|name| Tab::new().label(name)))
        .on_click(cx.listener(move |view, index: &usize, _, cx| {
            if let Some(action) = TrayAction::ALL.get(*index) {
                set(&mut view.draft_config, action.name().to_string());
                cx.notify();
            }
        }));
    profile_field(label, choice(tabs), cx)
}

fn title(text: &'static str) -> Div {
    div().font_weight(FontWeight::MEDIUM).child(text)
}

fn note(text: &'static str, cx: &App) -> Div {
    div()
        .text_xs()
        .text_color(cx.theme().muted_foreground)
        .child(text)
}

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
            t("general.language"),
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
        let caps = self.platform.capabilities();
        let content = if caps.autostart_supported {
            content.child(
                self.render_autostart_card(cx)
                    .id("autostart-card")
                    .test_support(),
            )
        } else {
            content
        };
        if caps.tray_supported {
            content.child(self.render_tray_card(cx).id("tray-card").test_support())
        } else {
            content
        }
    }

    fn render_autostart_card(&self, cx: &mut Context<Self>) -> Div {
        let choices = [
            None,
            Some(OpenAs::Window),
            Some(OpenAs::Minimized),
            Some(OpenAs::Tray),
        ];
        let names = [
            t("autostart.off"),
            t("common.window"),
            t("autostart.minimized"),
            t("autostart.tray"),
        ];
        let index = choices
            .iter()
            .position(|choice| *choice == self.draft_autostart);
        let without_tray =
            self.draft_autostart == Some(OpenAs::Tray) && self.draft_config.hide_tray_icon;
        let explanation = match self.draft_autostart {
            None => t("autostart.offHint"),
            Some(OpenAs::Window) => t("autostart.windowHint"),
            Some(OpenAs::Minimized) => t("autostart.minimizedHint"),
            Some(OpenAs::Tray) if without_tray => t("autostart.noTrayHint"),
            Some(OpenAs::Tray) => t("autostart.trayHint"),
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
            .child(title(t("autostart.heading")))
            .child(profile_field(t("autostart.atLogin"), choice(tabs), cx))
            .child(note(explanation, cx))
    }

    fn render_tray_card(&self, cx: &mut Context<Self>) -> Div {
        let config = &self.draft_config;
        let shows_icon = !config.hide_tray_icon;
        let icon = Switch::new("tray-icon")
            .small()
            .checked(shows_icon)
            .label(t("tray.show"))
            .on_click(cx.listener(|view, is_on: &bool, _, cx| {
                view.draft_config.hide_tray_icon = !is_on;
                cx.notify();
            }));
        let content = card(cx).child(title(t("autostart.tray"))).child(icon);
        if !shows_icon {
            return content;
        }
        let explanation = if config.close_to_tray {
            t("tray.closeKeepsRunning")
        } else {
            t("tray.closeQuits")
        };
        content
            .child(
                Switch::new("close-to-tray")
                    .small()
                    .checked(config.close_to_tray)
                    .label(t("tray.keepRunning"))
                    .on_click(cx.listener(|view, is_on: &bool, _, cx| {
                        view.draft_config.close_to_tray = *is_on;
                        cx.notify();
                    })),
            )
            .child(note(explanation, cx))
            .child(action_choice(
                "tray-click",
                t("tray.click"),
                TrayAction::for_click(config),
                |config, action| config.tray_click = Some(action),
                cx,
            ))
            .child(action_choice(
                "tray-double-click",
                t("tray.doubleClick"),
                TrayAction::for_double_click(config),
                |config, action| config.tray_double_click = Some(action),
                cx,
            ))
            .child(note(t("tray.clickHint"), cx))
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
        .children(
            [t("common.mute"), t("common.window"), t("tray.nothing")]
                .map(|name| Tab::new().label(name)),
        )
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

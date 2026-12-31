//! The window's own title bar, as an alternative to the one of the desktop.

use super::*;
use gpui_kit::component::TitleBar;
use gpui_kit::{Decorations, Pixels, WindowDecorations};

/// `is_own`: the window draws its title bar itself.
pub(super) fn window_options(is_own: bool) -> WindowOptions {
    let usual = if is_own {
        TitleBar::window_options()
    } else {
        WindowOptions::default()
    };
    WindowOptions {
        titlebar: Some(TitlebarOptions {
            title: Some(TITLE.into()),
            ..usual.titlebar.unwrap_or_default()
        }),
        window_decorations: Some(decorations(is_own)),
        ..usual
    }
}

/// With its own title bar, the window also draws its shadow on Linux, 20 pixels on each side. They
/// count as part of its size.
pub(super) fn shadow(is_own: bool) -> Pixels {
    px(if is_own && cfg!(target_os = "linux") {
        40.
    } else {
        0.
    })
}

fn decorations(is_own: bool) -> WindowDecorations {
    if is_own {
        WindowDecorations::Client
    } else {
        WindowDecorations::Server
    }
}

impl BridgeWindow {
    /// Linux switches at once. Elsewhere this is decided when the window opens.
    pub(super) fn apply_title_bar(&self, window: &Window) {
        window.request_decorations(decorations(!self.config.system_title_bar));
    }

    /// The desktop has the last word on Linux, so there are never two title bars or none.
    fn draws_title_bar(&self, window: &Window) -> bool {
        if cfg!(target_os = "linux") {
            matches!(window.window_decorations(), Decorations::Client { .. })
        } else {
            self.has_own_title_bar
        }
    }

    pub(super) fn with_title_bar(
        &self,
        content: Div,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> Div {
        if !self.draws_title_bar(window) {
            return content;
        }
        let close = cx.listener(|view, _, window, cx| {
            // A running call is ended properly first, as with the button of the desktop.
            if view.may_close(window, cx) {
                window.remove_window();
            }
        });
        v_flex()
            .size_full()
            .bg(cx.theme().background)
            .text_color(cx.theme().foreground)
            .child(
                TitleBar::new()
                    .on_close_window(close)
                    .child(div().text_sm().child(TITLE)),
            )
            .child(div().flex_1().min_h_0().child(content))
    }

    pub(super) fn render_title_bar_choice(&self, cx: &mut Context<Self>) -> Div {
        let is_system = self.draft_config.system_title_bar;
        let field = profile_field(
            t("titleBar.heading"),
            choice(
                TabBar::new("title-bar")
                    .segmented()
                    .selected_index(usize::from(is_system))
                    .children(
                        [t("titleBar.own"), t("titleBar.desktop")].map(|s| Tab::new().label(s)),
                    )
                    .on_click(cx.listener(|view, index: &usize, _, cx| {
                        view.draft_config.system_title_bar = *index == 1;
                        cx.notify();
                    })),
            ),
            cx,
        );
        let muted = cx.theme().muted_foreground;
        v_flex()
            .gap_1p5()
            .child(field)
            .when(!cfg!(target_os = "linux"), |fields| {
                let text = t("titleBar.hint");
                fields.child(div().text_xs().text_color(muted).child(text))
            })
    }
}

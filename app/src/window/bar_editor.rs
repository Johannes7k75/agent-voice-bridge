//! Changes the bar at the top right where it is.

use super::*;
use crate::assets::GRIP;
use gpui_kit::Hsla;
use std::cmp::Ordering;

/// A row on its way to another place. It is also what the mouse carries.
#[derive(Clone)]
struct DraggedItem {
    item: BarItem,
    index: usize,
    label: String,
}

impl Render for DraggedItem {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        h_flex()
            .h(px(30.))
            .px_2()
            .gap_2()
            .rounded_md()
            .border_1()
            .border_color(theme.border)
            .bg(theme.popover)
            .text_color(theme.popover_foreground)
            .shadow_md()
            .child(grip(theme.muted_foreground))
            .child(self.label.clone())
    }
}

fn grip(color: Hsla) -> Icon {
    Icon::empty().path(GRIP).xsmall().text_color(color)
}

impl BridgeWindow {
    pub(super) fn toggle_bar_editor(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.edits_bar = !self.edits_bar;
        self.settings_error = None;
        if self.edits_bar {
            self.bar_before = Some((self.config.mode_bar.clone(), self.selection.clone()));
            self.refresh_apps(window, cx);
        }
        cx.notify();
    }

    /// Every change is saved at once, so this one saves the former bar again.
    fn cancel_bar_editor(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some((bar, selection)) = self.bar_before.clone() {
            let was_hidden = !mode_bar::items(&self.config).contains(&selection);
            if bar != self.config.mode_bar {
                self.change_bar(|config| config.mode_bar = bar, cx);
            }
            // The error stays visible in the editor.
            if self.settings_error.is_some() {
                return;
            }
            if was_hidden && !self.session.is_running() {
                self.selection = selection;
            }
        }
        self.toggle_bar_editor(window, cx);
    }

    /// What is shown comes first and in its order, then everything else including running apps.
    fn bar_choices(&self) -> Vec<BarItem> {
        let mut choices = mode_bar::items(&self.config);
        let running = self
            .active_apps
            .iter()
            .filter(|app| find_same_app(&self.config.mappings, &app.id, Some(&app.name)).is_none());
        let running = running.map(|app| BarItem::App(app.id.clone()));
        for item in mode_bar::candidates(&self.config)
            .into_iter()
            .chain(running)
        {
            if !choices.contains(&item) {
                choices.push(item);
            }
        }
        choices
    }

    /// Applies and saves at once. Everything else in the file stays as it is there.
    pub(super) fn change_bar(
        &mut self,
        change: impl FnOnce(&mut AppConfig),
        cx: &mut Context<Self>,
    ) {
        let result = self.reload_config().and_then(|()| {
            let mut config = self.config.clone();
            change(&mut config);
            if let Some(path) = &self.config_path {
                config_file::save_to(path, &config)?;
                self.use_toml_profile = true;
            }
            self.config = config;
            self.keep_selection();
            Ok(())
        });
        self.settings_error = result.err().map(|error| format!("{error:#}"));
        cx.notify();
    }

    pub(super) fn render_bar_editor(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let shown = mode_bar::items(&self.config);
        let muted = cx.theme().muted_foreground;
        let mut rows: Vec<_> = self
            .bar_choices()
            .into_iter()
            .enumerate()
            .map(|(index, item)| self.render_bar_row(index, item, &shown, cx))
            .collect();
        if rows.len() > shown.len() {
            let divider = v_flex()
                .id("bar-divider")
                .test_support()
                .flex_none()
                .mt_1p5()
                .pt_2()
                .pb_1()
                .border_t_1()
                .border_color(cx.theme().border)
                .text_xs()
                .text_color(muted)
                .child(t("barEditor.available"));
            rows.insert(shown.len(), divider.into_any_element());
        }
        v_flex()
            .id("bar-editor")
            .test_support()
            .flex_none()
            .gap_2()
            .p_3()
            .rounded_md()
            .border_1()
            .border_color(cx.theme().border)
            .child(
                div()
                    .text_xs()
                    .text_color(muted)
                    .child(t("barEditor.explanation")),
            )
            .child(
                v_flex()
                    .id("bar-rows")
                    .max_h(px(240.))
                    .overflow_y_scroll()
                    .children(rows),
            )
            .children(
                self.settings_error
                    .clone()
                    .map(|error| div().text_xs().text_color(cx.theme().danger).child(error)),
            )
            .child(
                h_flex()
                    .justify_end()
                    .gap_2()
                    .child(
                        Button::new("cancel-bar-editor")
                            .small()
                            .ghost()
                            .label(t("common.cancel"))
                            .tooltip(t("barEditor.undo"))
                            .on_click(cx.listener(|view, _, window, cx| {
                                view.cancel_bar_editor(window, cx);
                            })),
                    )
                    .child(
                        Button::new("close-bar-editor")
                            .small()
                            .label(t("common.done"))
                            .on_click(cx.listener(|view, _, window, cx| {
                                view.toggle_bar_editor(window, cx);
                            })),
                    ),
            )
    }

    fn render_bar_row(
        &self,
        index: usize,
        item: BarItem,
        shown: &[BarItem],
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let is_shown = index < shown.len();
        let label = self.bar_label(&item, &self.config.mappings);
        let arrow = |id: &'static str, icon, hint, forward: bool, cx: &mut Context<Self>| {
            let item = item.clone();
            Button::new((id, index))
                .ghost()
                .xsmall()
                .icon(icon)
                .tooltip(hint)
                .disabled(if forward {
                    index + 1 == shown.len()
                } else {
                    index == 0
                })
                .on_click(cx.listener(move |view, _, _, cx| {
                    view.change_bar(|config| mode_bar::shift(config, &item, forward), cx);
                }))
        };
        let up = arrow(
            "bar-up",
            IconName::ChevronUp,
            t("barEditor.moveLeft"),
            false,
            cx,
        );
        let down = arrow(
            "bar-down",
            IconName::ChevronDown,
            t("barEditor.moveRight"),
            true,
            cx,
        );
        let dragged = DraggedItem {
            item: item.clone(),
            index,
            label: label.to_string(),
        };
        let target = item.clone();
        let line = cx.theme().primary;
        h_flex()
            .id(("bar-row", index))
            .test_support()
            .flex_none()
            .h(px(30.))
            .gap_2()
            // Hidden ones keep the space, so that all switches stand below each other.
            .child(
                div()
                    .flex_none()
                    .child(grip(cx.theme().muted_foreground))
                    .when(!is_shown, |grip| grip.invisible()),
            )
            .child(
                Switch::new(("bar-item", index))
                    .small()
                    .checked(is_shown)
                    // Something has to stay.
                    .disabled(is_shown && shown.len() == 1)
                    .on_click(cx.listener(move |view, is_on: &bool, _, cx| {
                        let is_on = *is_on;
                        view.change_bar(|config| mode_bar::set_shown(config, &item, is_on), cx);
                    })),
            )
            .child(div().flex_1().min_w_0().truncate().child(label))
            .when(is_shown, |row| {
                row.child(up)
                    .child(down)
                    .cursor_grab()
                    .on_drag(dragged, |dragged, _, _, cx| cx.new(|_| dragged.clone()))
                    // The line shows on which side it will land.
                    .drag_over::<DraggedItem>(move |style, dragged, _, _| {
                        match dragged.index.cmp(&index) {
                            Ordering::Less => style.border_b_2().border_color(line),
                            Ordering::Greater => style.border_t_2().border_color(line),
                            Ordering::Equal => style,
                        }
                    })
                    .on_drop(cx.listener(move |view, dragged: &DraggedItem, _, cx| {
                        view.change_bar(
                            |config| mode_bar::move_to(config, &dragged.item, &target),
                            cx,
                        );
                    }))
            })
            .into_any_element()
    }
}

//! fork: what the taskbar battery levels show (fork Issue #34, ported from the Electron fork's
//! src/main/taskbar-model.js). Which cards, in what order, and the one JSON line sent to
//! taskbar-battery.exe. Pure functions; fork_taskbar_runner drives the exe.

use std::cmp::Ordering;

use serde::Serialize;

use crate::card::Card;
use crate::estimate::urgency_compare;
use crate::icons::device_icon_name;

/// A level at or below this is drawn as low (whatever the notification thresholds are).
pub const LOW_AT: u8 = 20;
/// app.js: a device that failed this many reads in a row is shown as not answering, so not here.
pub const READS_BEFORE_REPORT: u32 = 3;

/// One device as taskbar-battery.exe draws it. The field order is the key order in the line.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Item {
    pub icon: String,
    pub level: u8,
    pub charging: bool,
    pub low: bool,
}

/// The cards to show: read since this launch (`since_ms`), not away, not hidden, readable; in the
/// order the window uses (`sortMode`), ties by id.
pub fn visible_devices(cards: &[Card], sort_mode: &str, since_ms: f64) -> Vec<Card> {
    let mut shown: Vec<Card> = cards
        .iter()
        .filter(|c| {
            c.online != Some(false)
                && !c.hidden
                && c.last_reading.is_some()
                && c.last_reading_at.is_some_and(|at| at >= since_ms)
                && c.failed_reads < READS_BEFORE_REPORT
        })
        .cloned()
        .collect();
    let manual = sort_mode == "manual";
    shown.sort_by(|a, b| {
        let first = if manual {
            a.order.unwrap_or(1e9).partial_cmp(&b.order.unwrap_or(1e9)).unwrap_or(Ordering::Equal)
        } else {
            urgency_compare(a, b)
        };
        first.then_with(|| a.id.cmp(&b.id))
    });
    shown
}

pub fn items_for(cards: &[Card], sort_mode: &str, since_ms: f64) -> Vec<Item> {
    visible_devices(cards, sort_mode, since_ms)
        .iter()
        .filter_map(|c| {
            let reading = c.last_reading?;
            let level = reading.capacity.min(100);
            Some(Item {
                icon: device_icon_name(
                    c.product.as_deref().unwrap_or(""),
                    c.driver_id.as_deref().unwrap_or(""),
                    c.custom_icon.as_deref(),
                    c.device_type.as_deref(),
                ),
                level,
                charging: reading.charging == Some(true),
                low: level <= LOW_AT,
            })
        })
        .collect()
}

/// `{"devices":[{"icon":"mouse","level":82,"charging":false,"low":false}]}`
pub fn line_for(items: &[Item]) -> String {
    #[derive(Serialize)]
    struct Line<'a> {
        devices: &'a [Item],
    }
    serde_json::to_string(&Line { devices: items }).unwrap_or_else(|_| r#"{"devices":[]}"#.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Reading;

    const SINCE: f64 = 1000.0;

    fn dev(id: &str, capacity: u8, at: f64) -> Card {
        Card {
            id: id.into(),
            product: Some("Thing".into()),
            online: Some(true),
            last_reading: Some(Reading::new(capacity, false)),
            last_reading_at: Some(at),
            ..Card::default()
        }
    }
    fn charging(mut c: Card) -> Card {
        c.last_reading = Some(Reading::new(c.last_reading.unwrap().capacity, true));
        c
    }
    fn ids(cards: Vec<Card>) -> Vec<String> {
        cards.into_iter().map(|c| c.id).collect()
    }
    fn item(icon: &str, level: u8, charging: bool, low: bool) -> Item {
        Item { icon: icon.into(), level, charging, low }
    }
    fn one(c: Card) -> Item {
        items_for(&[c], "urgent", SINCE).remove(0)
    }

    #[test]
    fn constants() {
        assert_eq!(LOW_AT, 20);
        assert_eq!(READS_BEFORE_REPORT, 3);
    }

    #[test]
    fn shows_only_devices_read_since_start_online_not_hidden_readable() {
        let cards = vec![
            dev("ok", 50, 2000.0),
            dev("before", 50, 999.0),
            Card { online: Some(false), ..dev("off", 50, 2000.0) },
            Card { hidden: true, ..dev("hidden", 50, 2000.0) },
            Card { failed_reads: 3, ..dev("failing", 50, 2000.0) },
            Card { failed_reads: 2, ..dev("once", 50, 2000.0) },
            Card { last_reading: None, ..dev("none", 50, 2000.0) },
        ];
        let mut got = ids(visible_devices(&cards, "urgent", SINCE));
        got.sort();
        assert_eq!(got, vec!["ok", "once"]);
    }

    #[test]
    fn no_reading_or_no_read_time_is_not_shown() {
        let cards = vec![
            Card { last_reading: None, ..dev("noReading", 50, 2000.0) },
            Card { last_reading_at: None, ..dev("noTime", 50, 2000.0) },
        ];
        assert!(visible_devices(&cards, "", SINCE).is_empty());
        assert!(visible_devices(&[], "", SINCE).is_empty());
    }

    #[test]
    fn read_exactly_at_start_is_shown() {
        assert_eq!(ids(visible_devices(&[dev("a", 50, SINCE)], "", SINCE)), vec!["a"]);
    }

    #[test]
    fn urgent_order_draining_first_then_charging() {
        let cards = vec![charging(dev("c10", 10, 2000.0)), dev("d80", 80, 2000.0)];
        assert_eq!(ids(visible_devices(&cards, "urgent", SINCE)), vec!["d80", "c10"]);
    }

    #[test]
    fn urgent_is_the_default_order() {
        let cards = vec![charging(dev("c10", 10, 2000.0)), dev("d80", 80, 2000.0)];
        assert_eq!(ids(visible_devices(&cards, "", SINCE)), vec!["d80", "c10"]);
    }

    #[test]
    fn manual_order_follows_order() {
        let cards = vec![
            Card { order: Some(2.0), ..dev("a", 10, 2000.0) },
            Card { order: Some(1.0), ..dev("b", 90, 2000.0) },
        ];
        assert_eq!(ids(visible_devices(&cards, "manual", SINCE)), vec!["b", "a"]);
    }

    #[test]
    fn ties_are_broken_by_id() {
        let cards = vec![
            dev("zz", 100, 2000.0),
            dev("aa", 100, 2000.0),
            charging(dev("zc", 50, 2000.0)),
            charging(dev("ac", 50, 2000.0)),
        ];
        assert_eq!(ids(visible_devices(&cards, "urgent", SINCE)), vec!["aa", "zz", "ac", "zc"]);
        assert_eq!(ids(visible_devices(&cards, "manual", SINCE)), vec!["aa", "ac", "zc", "zz"]);
    }

    #[test]
    fn low_is_20_or_below_also_while_charging() {
        assert!(one(dev("x", 20, 2000.0)).low);
        assert!(!one(dev("x", 21, 2000.0)).low);
        assert!(one(dev("x", 0, 2000.0)).low);
        assert!(one(charging(dev("x", 15, 2000.0))).low);
    }

    #[test]
    fn low_ignores_the_alert_threshold() {
        let low = |capacity, threshold| one(Card { alert_threshold: threshold, ..dev("x", capacity, 2000.0) }).low;
        assert!(low(15, None));
        assert!(!low(25, None));
        assert!(!low(25, Some(40.0)));
        assert!(low(20, Some(5.0)));
    }

    #[test]
    fn levels_are_clamped_to_0_100() {
        let level = |capacity| {
            let mut c = dev("x", 0, 2000.0);
            c.last_reading = Some(Reading { capacity, ..Reading::new(0, false) });
            one(c).level
        };
        assert_eq!(level(101), 100);
        assert_eq!(level(0), 0);
        assert_eq!(level(100), 100);
    }

    #[test]
    fn charging_unknown_is_not_charging() {
        let mut c = dev("x", 50, 2000.0);
        c.last_reading = Some(Reading { charging: None, ..Reading::new(50, false) });
        assert!(!one(c).charging);
    }

    #[test]
    fn items_carry_the_icon_name_and_charging_flag() {
        let cards = vec![
            Card { product: Some("G502 Mouse".into()), ..dev("m", 82, 2000.0) },
            Card { custom_icon: Some("🎧".into()), ..charging(dev("h", 45, 2000.0)) },
        ];
        assert_eq!(
            items_for(&cards, "urgent", SINCE),
            vec![item("mouse", 82, false, false), item("headset", 45, true, false)]
        );
    }

    #[test]
    fn icon_names_match_the_window() {
        let icon = |custom: Option<&str>, product: &str| {
            one(Card { custom_icon: custom.map(String::from), product: Some(product.into()), ..dev("x", 50, 2000.0) }).icon
        };
        assert_eq!(icon(Some("keyboard"), "Thing"), "keyboard");
        assert_eq!(icon(Some("🎧"), "Thing"), "headset");
        assert_eq!(icon(None, "G502 Mouse"), "mouse");
        assert_eq!(icon(Some("nonsense"), "X"), "plug");
    }

    #[test]
    fn line_format() {
        assert_eq!(
            line_for(&[item("mouse", 82, false, false), item("headset", 18, true, true)]),
            r#"{"devices":[{"icon":"mouse","level":82,"charging":false,"low":false},{"icon":"headset","level":18,"charging":true,"low":true}]}"#
        );
        assert_eq!(line_for(&[]), r#"{"devices":[]}"#);
    }
}

use std::sync::Mutex;

use serde::Serialize;
use tauri::{
    webview::{Color, NewWindowResponse},
    AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

pub const STRIPE_PAYMENT_WINDOW_LABEL: &str = "stripe-payment";
const STRIPE_PAYMENT_WINDOW_CLOSED_EVENT: &str = "stripe-payment-window-closed";

#[derive(Clone, Debug, PartialEq, Eq)]
struct StripePaymentWindowBinding {
    session_id: String,
    window_instance_id: String,
    user_id: i64,
}

#[derive(Default)]
pub struct StripePaymentWindowState {
    binding: Mutex<Option<StripePaymentWindowBinding>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StripePaymentWindowClosedPayload {
    session_id: String,
    window_instance_id: String,
    user_id: i64,
}

fn validate_identifier(value: &str, field: &str) -> Result<(), String> {
    let valid = (16..=128).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'));
    if valid {
        Ok(())
    } else {
        Err(format!("INVALID_PAYMENT_SESSION: invalid {field}"))
    }
}

fn ensure_allowed_caller(window: &WebviewWindow, allow_payment_window: bool) -> Result<(), String> {
    let label = window.label();
    if label == "main" || (allow_payment_window && label == STRIPE_PAYMENT_WINDOW_LABEL) {
        Ok(())
    } else {
        Err("PAYMENT_WINDOW_ACCESS_DENIED: command is restricted to payment windows".to_string())
    }
}

fn is_allowed_payment_popup_url(url: &Url) -> bool {
    // Stripe may hand 3DS verification to any issuer-owned HTTPS origin. Some
    // flows first create about:blank and navigate it after the popup exists.
    url.scheme() == "https" || url.as_str() == "about:blank"
}

#[tauri::command]
// Must stay async: WebView2 can deadlock when a webview window is built from a
// synchronous Tauri command on Windows (tauri-apps/wry#583).
pub async fn open_stripe_payment_window(
    app: AppHandle,
    window: WebviewWindow,
    session_id: String,
    window_instance_id: String,
    user_id: i64,
) -> Result<(), String> {
    ensure_allowed_caller(&window, false)?;
    validate_identifier(&session_id, "session_id")?;
    validate_identifier(&window_instance_id, "window_instance_id")?;
    if user_id <= 0 {
        return Err("INVALID_PAYMENT_SESSION: invalid user_id".to_string());
    }

    if let Some(existing) = app.get_webview_window(STRIPE_PAYMENT_WINDOW_LABEL) {
        existing
            .destroy()
            .map_err(|error| format!("PAYMENT_WINDOW_OPEN_FAILED: {error}"))?;
    }

    let binding = StripePaymentWindowBinding {
        session_id,
        window_instance_id,
        user_id,
    };
    let payment_window = WebviewWindowBuilder::new(
        &app,
        STRIPE_PAYMENT_WINDOW_LABEL,
        WebviewUrl::App("index.html".into()),
    )
    .title("猫头鹰安全支付")
    .inner_size(520.0, 760.0)
    .min_inner_size(480.0, 620.0)
    .resizable(false)
    .maximizable(false)
    .fullscreen(false)
    .focused(false)
    .visible(false)
    .decorations(false)
    .skip_taskbar(true)
    .background_color(Color(0xF2, 0xF1, 0xEC, 0xFF))
    .on_new_window(|url, _features| {
        if is_allowed_payment_popup_url(&url) {
            NewWindowResponse::Allow
        } else {
            NewWindowResponse::Deny
        }
    })
    .build()
    .map_err(|error| format!("PAYMENT_WINDOW_OPEN_FAILED: {error}"))?;

    *app.state::<StripePaymentWindowState>()
        .binding
        .lock()
        .map_err(|_| "PAYMENT_WINDOW_STATE_POISONED: 支付窗口状态锁已损坏".to_string())? =
        Some(binding.clone());

    let app_handle = app.clone();
    payment_window.on_window_event(move |event| {
        if !matches!(event, tauri::WindowEvent::Destroyed) {
            return;
        }

        let current_state = app_handle.state::<StripePaymentWindowState>();
        if let Ok(mut current) = current_state.binding.lock() {
            if current.as_ref() == Some(&binding) {
                *current = None;
            }
        }
        let _ = app_handle.emit_to(
            "main",
            STRIPE_PAYMENT_WINDOW_CLOSED_EVENT,
            StripePaymentWindowClosedPayload {
                session_id: binding.session_id.clone(),
                window_instance_id: binding.window_instance_id.clone(),
                user_id: binding.user_id,
            },
        );
    });

    Ok(())
}

#[tauri::command]
pub async fn close_stripe_payment_window(
    app: AppHandle,
    window: WebviewWindow,
    session_id: String,
    window_instance_id: String,
    user_id: i64,
) -> Result<(), String> {
    ensure_allowed_caller(&window, true)?;
    validate_identifier(&session_id, "session_id")?;
    validate_identifier(&window_instance_id, "window_instance_id")?;

    let expected = StripePaymentWindowBinding {
        session_id,
        window_instance_id,
        user_id,
    };
    let current = app
        .state::<StripePaymentWindowState>()
        .binding
        .lock()
        .map_err(|_| "PAYMENT_WINDOW_STATE_POISONED: 支付窗口状态锁已损坏".to_string())?
        .clone();
    if current.as_ref() != Some(&expected) {
        return Err("PAYMENT_WINDOW_SESSION_MISMATCH: payment window binding changed".to_string());
    }

    if let Some(payment_window) = app.get_webview_window(STRIPE_PAYMENT_WINDOW_LABEL) {
        payment_window
            .destroy()
            .map_err(|error| format!("PAYMENT_WINDOW_CLOSE_FAILED: {error}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{is_allowed_payment_popup_url, validate_identifier};
    use tauri::Url;

    #[test]
    fn payment_session_identifiers_are_strict_and_log_safe() {
        assert!(validate_identifier("12345678-1234-1234-1234-123456789abc", "id").is_ok());
        assert!(validate_identifier("short", "id").is_err());
        assert!(validate_identifier("1234567890123456?client_secret=secret", "id").is_err());
    }

    #[test]
    fn payment_popups_only_allow_safe_web_urls() {
        assert!(is_allowed_payment_popup_url(
            &Url::parse("https://hooks.stripe.com/redirect/authenticate").unwrap()
        ));
        assert!(is_allowed_payment_popup_url(
            &Url::parse("https://issuer.example/3ds/challenge").unwrap()
        ));
        assert!(is_allowed_payment_popup_url(
            &Url::parse("about:blank").unwrap()
        ));
        assert!(!is_allowed_payment_popup_url(
            &Url::parse("http://hooks.stripe.com/redirect/authenticate").unwrap()
        ));
        assert!(!is_allowed_payment_popup_url(
            &Url::parse("javascript:alert(1)").unwrap()
        ));
    }
}

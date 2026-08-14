mod commands;
mod types;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::default().build());

    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build());

    builder
        .manage(commands::documents::DocumentCancelState::default())
        .manage(commands::documents::PdfCheckpointLocks::default())
        .manage(commands::search::SearchCancelState::default())
        .manage(commands::pkulaw_mcp::PkulawMcpProbeState::default())
        .manage(commands::pkulaw_mcp::PkulawMcpCallState::default())
        .manage(commands::fs::AuthorizedCaseRoots::default())
        .manage(commands::system::UnsavedDocumentState::default())
        .manage(commands::stripe_payment::StripePaymentWindowState::default())
        .invoke_handler(tauri::generate_handler![
            commands::account_api::account_api_request,
            commands::documents::read_document_as_markdown,
            commands::documents::read_pdf_pages_as_markdown,
            commands::documents::cancel_document_read,
            commands::documents::get_pdf_page_count,
            commands::documents::build_evidence_print_pdf,
            commands::evidence_catalog::build_evidence_catalog_pdf,
            commands::fts::fts_index_case,
            commands::fts::fts_index_file,
            commands::fts::fts_search,
            commands::fts::fts_get_index_status,
            commands::fs::read_file,
            commands::fs::read_docx_file_bytes,
            commands::fs::read_pdf_file_bytes,
            commands::fs::get_pdf_file_info,
            commands::fs::read_pdf_file_range,
            commands::fs::create_case,
            commands::fs::write_file,
            commands::fs::write_file_bytes,
            commands::fs::write_case_file,
            commands::fs::write_case_file_if_fingerprint,
            commands::fs::write_case_file_bytes,
            commands::fs::list_directory,
            commands::fs::list_directory_entries,
            commands::fs::read_text_file_range,
            commands::fs::get_file_fingerprint,
            commands::ocr_stats::scan_ocr_directory_stats,
            commands::ocr_cache::read_ocr_cache_text,
            commands::ocr_cache::filter_uncached_ocr_files,
            commands::ocr_cache::write_ocr_cache_text,
            commands::ocr_cache::list_ocr_cache_entries,
            commands::fs::authorize_case_assets,
            commands::fs::authorize_external_path,
            commands::fs::copy_file,
            commands::fs::copy_directory,
            commands::fs::preprocess_file,
            commands::fs::canonicalize_path,
            commands::fs::delete_file,
            commands::fs::create_directory,
            commands::search::search_in_directory,
            commands::search::cancel_search_request,
            commands::system::get_user_home,
            commands::system::set_unsaved_document_count,
            commands::system::credential_storage_mode,
            commands::system::secure_credential_store_available,
            commands::system::set_secure_credential,
            commands::system::get_secure_credential,
            commands::system::delete_secure_credential,
            commands::system::import_development_keychain_credentials,
            commands::workflow_entitlement::verify_workflow_entitlement,
            commands::stripe_payment::open_stripe_payment_window,
            commands::stripe_payment::close_stripe_payment_window,
            commands::llm::start_llm_stream,
            commands::llm::cancel_llm_stream,
            commands::web_search::glm_web_search,
            commands::pkulaw_mcp::list_pkulaw_mcp_services,
            commands::pkulaw_mcp::probe_pkulaw_mcp,
            commands::pkulaw_mcp::cancel_pkulaw_mcp_probe,
            commands::pkulaw_mcp::call_pkulaw_mcp_tool,
            commands::pkulaw_mcp::cancel_pkulaw_mcp_call,
        ])
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }

            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                #[cfg(target_os = "macos")]
                {
                    let _ = window.hide();
                    api.prevent_close();
                }

                #[cfg(not(target_os = "macos"))]
                {
                    use tauri::Manager;
                    api.prevent_close();
                    let win = window.clone();
                    let app = window.app_handle().clone();
                    tauri::async_runtime::spawn(async move {
                        use tauri_plugin_dialog::DialogExt;
                        let unsaved_count = app
                            .state::<commands::system::UnsavedDocumentState>()
                            .count();
                        let message = if unsaved_count > 0 {
                            format!(
                                "有 {} 份文档尚未保存。确定放弃修改并退出猫头鹰？",
                                unsaved_count
                            )
                        } else {
                            "确定退出猫头鹰？".to_string()
                        };
                        let confirmed = app
                            .dialog()
                            .message(message)
                            .title("退出确认")
                            .kind(tauri_plugin_dialog::MessageDialogKind::Warning)
                            .blocking_show();

                        if confirmed {
                            let _ = win.destroy();
                        }
                    });
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            {
                use tauri::Manager;

                match &event {
                    tauri::RunEvent::Reopen {
                        has_visible_windows: false,
                        ..
                    } => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    tauri::RunEvent::ExitRequested { api, code, .. } if code.is_none() => {
                        let unsaved_count = app
                            .state::<commands::system::UnsavedDocumentState>()
                            .count();
                        if unsaved_count > 0 {
                            use tauri_plugin_dialog::DialogExt;
                            let confirmed = app
                                .dialog()
                                .message(format!(
                                    "有 {} 份文档尚未保存。确定放弃修改并退出猫头鹰？",
                                    unsaved_count
                                ))
                                .title("退出确认")
                                .kind(tauri_plugin_dialog::MessageDialogKind::Warning)
                                .blocking_show();
                            if !confirmed {
                                api.prevent_exit();
                            }
                        }
                    }
                    _ => {}
                }
            }
            let _ = (app, event); // suppress unused warnings on non-macOS
        });
}

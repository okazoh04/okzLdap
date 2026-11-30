mod commands;
mod crypto;
mod errors;
mod ldap_ops;
mod ldif;
mod schema;
mod ssh_tunnel;
mod state;

use state::AppState;
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .manage(AppState::new())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let state = app.state::<AppState>();
            let key = crypto::load_or_create_key(app.handle());
            let _ = state.crypto_key.set(key);
            *state.connections.lock().unwrap() = commands::load_connections(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_connections,
            commands::save_connection,
            commands::delete_connection,
            commands::test_connection,
            commands::connect,
            commands::disconnect,
            commands::connected_ids,
            commands::list_children,
            commands::search_entries,
            commands::get_entry,
            commands::save_entry,
            commands::add_entry,
            commands::delete_entry,
            commands::verify_password,
            commands::set_password,
            commands::set_photo,
            commands::export_ldif,
            commands::import_ldif,
            commands::pick_key_file,
            commands::list_attr_candidates,
            commands::list_attr_names,
        ])
        .run(tauri::generate_context!())
        .expect("okzLdap の起動に失敗しました");
}

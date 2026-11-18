mod commands;
mod crypto;
mod ldap_ops;
mod state;

use state::AppState;
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .manage(AppState::new())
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
        ])
        .run(tauri::generate_context!())
        .expect("okzLdap の起動に失敗しました");
}

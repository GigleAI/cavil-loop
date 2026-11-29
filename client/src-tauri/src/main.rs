// The desktop app's entry point. Everything is in lib.rs: iOS (and later Android) start the same
// app from there through `tauri::mobile_entry_point`, so the program itself is a library (GitHub#778).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    cavil_loop_client_lib::run()
}

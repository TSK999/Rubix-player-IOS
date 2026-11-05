//! Deliberately limited diagnostics: no URLs, queries, usernames or auth parameters.
use serde_json::Value;
#[inline]
pub fn event(name: &str, fields: Value) {
    #[cfg(debug_assertions)]
    eprintln!("[rubix-library] {name} {fields}");
    #[cfg(not(debug_assertions))]
    let _ = (name, fields);
}

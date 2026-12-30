//! Finding the OpenPencil MCP server that agents connect to.

use super::path::search_dirs;

/// Name of the MCP entry point installed by `@open-pencil/mcp`.
pub(super) const MCP_EXECUTABLE: &str = "openpencil-mcp-http";
/// Bound on the directories reported back to the settings diagnostics.
const MAX_REPORTED_SEARCH_DIRS: usize = 12;

fn push_unique_dir(dirs: &mut Vec<String>, dir: String) {
    if !dirs.contains(&dir) {
        dirs.push(dir);
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpLookup {
    available: bool,
    path: Option<String>,
    /// Existing directories that were searched, for diagnostics.
    searched: Vec<String>,
}

/// Tauri installs externalBin beside the desktop executable, without the target triple.
pub(crate) fn bundled_path() -> Option<std::path::PathBuf> {
    let name = "openpencil-mglabs-mcp";
    let path = std::env::current_exe()
        .ok()?
        .with_file_name(format!("{name}{}", std::env::consts::EXE_SUFFIX));
    path.is_file().then_some(path)
}

#[tauri::command]
pub fn mcp_lookup() -> McpLookup {
    let resolved = if cfg!(feature = "mglabs") {
        bundled_path()
    } else {
        which::which(MCP_EXECUTABLE).ok()
    };
    let path = resolved.as_ref().map(|p| p.display().to_string());
    let mut searched: Vec<String> = Vec::new();
    if let Some(dir) = resolved.as_ref().and_then(|p| p.parent()) {
        push_unique_dir(&mut searched, dir.display().to_string());
    }
    if !cfg!(feature = "mglabs") {
        for dir in search_dirs() {
            push_unique_dir(&mut searched, dir.display().to_string());
        }
    }
    searched.truncate(MAX_REPORTED_SEARCH_DIRS);
    McpLookup {
        available: resolved.is_some(),
        path,
        searched,
    }
}

//! `library.lock`: a library is open in at most one app instance (section 9).
//!
//! The lock is an exclusive operating-system file lock (`flock` on Unix,
//! `LockFileEx` on Windows, via `std::fs::File::try_lock`). The operating
//! system releases it when the process ends, also after a crash or a kill, so
//! a stale lock file never blocks the library. The file content (process id,
//! app version, time) only helps diagnosis.

use std::fs::{File, OpenOptions};
use std::io::{self, Write};
use std::path::Path;

use crate::clock::Timestamp;

#[derive(Debug, thiserror::Error)]
pub enum LockError {
    #[error("the library is open in another instance of Project Write")]
    Locked,
    #[error("file locks are not supported at this location: {0}")]
    Unsupported(io::Error),
    #[error("cannot open library.lock: {0}")]
    Io(#[from] io::Error),
}

/// Holds the lock until dropped.
#[derive(Debug)]
pub struct LibraryLock {
    file: File,
}

impl LibraryLock {
    /// Takes the lock on `path` (created if missing) without waiting.
    pub fn acquire(path: &Path, now: Timestamp) -> Result<Self, LockError> {
        let mut options = OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW).mode(0o600);
        }
        let mut file = options.open(path)?;
        match file.try_lock() {
            Ok(()) => {}
            Err(std::fs::TryLockError::WouldBlock) => return Err(LockError::Locked),
            Err(std::fs::TryLockError::Error(error))
                if error.kind() == io::ErrorKind::Unsupported =>
            {
                return Err(LockError::Unsupported(error));
            }
            Err(std::fs::TryLockError::Error(error)) => return Err(LockError::Io(error)),
        }
        // Diagnostic content; the lock itself is what matters.
        let info = format!(
            "{{\"pid\": {}, \"appVersion\": \"{}\", \"lockedAt\": \"{}\"}}\n",
            std::process::id(),
            env!("CARGO_PKG_VERSION"),
            now.to_iso()
        );
        file.set_len(0)?;
        file.write_all(info.as_bytes())?;
        file.flush()?;
        Ok(Self { file })
    }
}

impl Drop for LibraryLock {
    /// Gives the lock back at once. Closing the file is not enough: a program
    /// started a moment ago can still hold a copy of it.
    fn drop(&mut self) {
        // It was held, and closing the file is what else can be done.
        let _ = self.file.unlock();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A program started at this moment (LanguageTool, a file manager) holds
    /// a copy of the open file until it runs its own code.
    #[test]
    fn a_copy_of_the_open_file_does_not_keep_a_closed_library_locked() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.lock");
        let lock = LibraryLock::acquire(&path, Timestamp::now()).unwrap();
        let _inherited = lock.file.try_clone().unwrap();
        assert!(matches!(
            LibraryLock::acquire(&path, Timestamp::now()),
            Err(LockError::Locked)
        ));
        drop(lock);
        LibraryLock::acquire(&path, Timestamp::now()).unwrap();
    }
}

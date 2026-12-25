//! Security checks shared by all services (section 20).
//!
//! * [`navigation`]: the addresses the main window may show.
//! * [`paths`]: library-relative path resolution that rejects traversal,
//!   reserved names and symbolic links.

pub mod navigation;
pub mod paths;

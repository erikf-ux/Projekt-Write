//! Child processes that end with the app, also when it crashes or is ended
//! by force. The standard library leaves a child running then.
//!
//! - **Windows:** the child belongs to a job object that ends its processes
//!   with its last handle; the system closes the handles of an ended app.
//! - **Linux:** the kernel ends the child with the thread that started it
//!   (`PR_SET_PDEATHSIG`), so that thread has to outlive the child: see
//!   [`EndsWithApp::spawn`].
//! - Other systems have no such means; there the child ends with [`Drop`].
//!
//! Next to `filesystem::windows` the only module with `unsafe`: the calls
//! below are system calls with plain data.

#![allow(unsafe_code)]

use std::io;
use std::process::{Child, Command};

/// A running child that is ended when this value is dropped, or with the app.
pub struct EndsWithApp {
    child: Child,
    #[cfg(windows)]
    _job: job::Job,
}

impl EndsWithApp {
    /// Starts `command`. On Linux the calling thread must live as long as
    /// the child is wanted: the system ends the child together with it.
    pub fn spawn(command: &mut Command) -> io::Result<Self> {
        #[cfg(target_os = "linux")]
        die_with_parent(command);
        #[cfg(windows)]
        let job = job::Job::new()?;
        let child = command.spawn()?;
        let started = Self {
            child,
            #[cfg(windows)]
            _job: job,
        };
        #[cfg(windows)]
        started._job.add(&started.child)?;
        Ok(started)
    }

    /// Whether the child has ended on its own.
    pub fn has_ended(&mut self) -> bool {
        self.child.try_wait().ok().flatten().is_some()
    }
}

impl Drop for EndsWithApp {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(target_os = "linux")]
fn die_with_parent(command: &mut Command) {
    use std::os::unix::process::CommandExt;
    let app = std::process::id();
    // SAFETY: between fork and exec only `prctl` and `getppid` run, both
    // async-signal-safe; the closure allocates nothing and takes no lock.
    unsafe {
        command.pre_exec(move || {
            if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL) != 0 {
                return Err(io::Error::last_os_error());
            }
            // The app ended before the call: nobody would end this child.
            if libc::getppid().cast_unsigned() != app {
                return Err(io::Error::from_raw_os_error(libc::ESRCH));
            }
            Ok(())
        });
    }
}

#[cfg(windows)]
mod job {
    use std::io;
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use std::process::Child;

    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
        SetInformationJobObject,
    };

    /// A job object whose processes end when it is closed.
    pub struct Job(OwnedHandle);

    impl Job {
        pub fn new() -> io::Result<Self> {
            // SAFETY: null for "no attributes" and "no name"; the returned
            // handle is checked and owned by nobody else. It is not
            // inherited, so the app holds the only one.
            let job = unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() {
                    return Err(io::Error::last_os_error());
                }
                Self(OwnedHandle::from_raw_handle(handle))
            };
            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            // SAFETY: a valid handle, and a structure of the kind and size
            // named, which lives until the call returns.
            let done = unsafe {
                SetInformationJobObject(
                    job.0.as_raw_handle(),
                    JobObjectExtendedLimitInformation,
                    (&raw const limits).cast(),
                    size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                )
            };
            if done == 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(job)
        }

        pub fn add(&self, child: &Child) -> io::Result<()> {
            // SAFETY: both handles are open as long as `self` and `child`.
            let done =
                unsafe { AssignProcessToJobObject(self.0.as_raw_handle(), child.as_raw_handle()) };
            if done == 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        }
    }
}

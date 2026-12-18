//! Durations of the steps of opening a library, written to the log so a
//! slow start can be traced to its step on every system (F-67).

use std::time::{Duration, Instant};

/// Measures named steps one after the other.
#[derive(Debug)]
pub struct StepTimes {
    start: Instant,
    last: Instant,
    steps: Vec<(&'static str, Duration)>,
}

impl StepTimes {
    /// Starts measuring now.
    pub fn start() -> Self {
        let now = Instant::now();
        Self {
            start: now,
            last: now,
            steps: Vec::new(),
        }
    }

    /// Ends the step `name`: the time since the previous step (or the start).
    pub fn step(&mut self, name: &'static str) {
        let now = Instant::now();
        self.steps.push((name, now - self.last));
        self.last = now;
    }

    /// Time since the start.
    pub fn total(&self) -> Duration {
        self.last - self.start
    }

    /// `"<total> ms (<step> <ms> ms, …)"` for the log.
    pub fn summary(&self) -> String {
        let steps = self
            .steps
            .iter()
            .map(|(name, duration)| format!("{name} {} ms", duration.as_millis()))
            .collect::<Vec<_>>()
            .join(", ");
        format!("{} ms ({steps})", self.total().as_millis())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn summary_names_every_step_in_order() {
        let mut times = StepTimes::start();
        times.step("check");
        std::thread::sleep(Duration::from_millis(5));
        times.step("scan");
        let summary = times.summary();
        assert!(summary.contains("(check "), "{summary}");
        assert!(summary.find("check").unwrap() < summary.find("scan").unwrap());
        assert!(times.total() >= Duration::from_millis(5));
    }
}

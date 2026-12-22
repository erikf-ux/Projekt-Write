//! Sending a prepared request (ADR 0045, decisions 7, 8 and 12): `reqwest`
//! with `rustls` and `ring`, certificates checked by the system, the proxy
//! of the system, no redirects, HTTPS only, time limits, a size limit for
//! the answer, no retries and no connection kept open afterwards.

use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::{Client, Method};

use super::provider::Built;

/// Time to set up the connection.
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// Time for the whole request, answer included.
pub const RESPONSE_TIMEOUT: Duration = Duration::from_secs(300);
/// Largest answer read.
pub const MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024;

/// A response as received.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Response {
    pub status: u16,
    pub body: Vec<u8>,
}

/// Why no response arrived.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    /// No connection, or it broke off (DNS, TLS, proxy …).
    Connection,
    /// A time limit passed.
    Timeout,
    /// The answer is larger than [`MAX_RESPONSE_BYTES`].
    TooLarge,
    /// The HTTP client could not be set up, or a header value is invalid.
    Setup,
}

impl Failure {
    pub const fn id(self) -> &'static str {
        match self {
            Failure::Connection => "connection",
            Failure::Timeout => "timeout",
            Failure::TooLarge => "too large",
            Failure::Setup => "setup",
        }
    }
}

/// The client for the providers. `test_server`: requests go to a local test
/// server over plain HTTP and past any proxy (tests and e2e builds only).
pub fn client(test_server: bool) -> Result<Client, Failure> {
    // ring is the crypto of rustls (ADR 0045, decision 7); installing it
    // twice is harmless. rustls marks it deprecated because ring has no
    // post-quantum key exchange: the connection uses X25519 or ECDHE, as
    // most browsers did until recently. aws-lc-rs would bring a C library
    // build of its own.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut builder = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(RESPONSE_TIMEOUT)
        .pool_max_idle_per_host(0)
        .https_only(!test_server);
    if test_server {
        builder = builder.no_proxy();
    }
    builder.build().map_err(|error| {
        log::warn!("ai: http client not set up: {error}");
        Failure::Setup
    })
}

fn failure(error: &reqwest::Error) -> Failure {
    if error.is_timeout() {
        Failure::Timeout
    } else {
        Failure::Connection
    }
}

/// Sends `built` with `key` in its key header: exactly the headers and the
/// body the preview showed.
pub async fn send(client: &Client, built: &Built, key: &str) -> Result<Response, Failure> {
    let method = if built.method == "POST" {
        Method::POST
    } else {
        Method::GET
    };
    let mut headers = HeaderMap::new();
    let all = built.headers_with_key(key);
    let last = all.len().saturating_sub(1);
    for (index, (name, value)) in all.into_iter().enumerate() {
        let mut value = HeaderValue::from_str(&value).map_err(|_| Failure::Setup)?;
        // The key header comes last; it is kept out of debug output.
        value.set_sensitive(index == last);
        headers.append(HeaderName::from_static(name), value);
    }
    let mut request = client.request(method, &built.url).headers(headers);
    if built.method == "POST" {
        request = request.body(built.body.clone());
    }
    let mut response = request.send().await.map_err(|error| failure(&error))?;
    let status = response.status().as_u16();
    if response
        .content_length()
        .is_some_and(|length| length > MAX_RESPONSE_BYTES as u64)
    {
        return Err(Failure::TooLarge);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| failure(&error))? {
        if body.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err(Failure::TooLarge);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(Response { status, body })
}

//! Tests of the assistant against a local test server: what goes out must be
//! exactly what the preview showed (plan of Phase 23, package C).

use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use super::*;
use crate::clock::Timestamp;

/// What the test server answers to one connection.
enum Reply {
    /// A complete HTTP response.
    Http(String),
    /// Reads the request and keeps the connection open without answering.
    Hang,
}

fn json(status: u16, body: &str) -> Reply {
    Reply::Http(format!(
        "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
        body.len()
    ))
}

struct TestServer {
    origin: String,
    requests: Arc<Mutex<Vec<Vec<u8>>>>,
}

impl TestServer {
    fn requests(&self) -> Vec<Vec<u8>> {
        self.requests.lock().unwrap().clone()
    }
}

/// Reads one request: the head up to the blank line, then `content-length`
/// bytes of body.
fn read_request(stream: &mut std::net::TcpStream) -> Vec<u8> {
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    let mut data = Vec::new();
    let mut buffer = [0u8; 8192];
    loop {
        if let Some(end) = data.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&data[..end]).to_lowercase();
            let length: usize = head
                .lines()
                .find_map(|line| line.strip_prefix("content-length: "))
                .map_or(0, |value| value.trim().parse().unwrap());
            if data.len() >= end + 4 + length {
                return data;
            }
        }
        match stream.read(&mut buffer) {
            Ok(0) | Err(_) => return data,
            Ok(read) => data.extend_from_slice(&buffer[..read]),
        }
    }
}

fn serve(replies: Vec<Reply>) -> TestServer {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let requests = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&requests);
    thread::spawn(move || {
        for reply in replies {
            let Ok((mut stream, _)) = listener.accept() else {
                return;
            };
            let request = read_request(&mut stream);
            seen.lock().unwrap().push(request);
            match reply {
                Reply::Http(response) => {
                    let _ = stream.write_all(response.as_bytes());
                }
                Reply::Hang => thread::sleep(Duration::from_secs(30)),
            }
        }
    });
    TestServer { origin, requests }
}

fn service(origin: &str, key_store: bool) -> (AiService, tempfile::TempDir) {
    let base = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("target")
        .join("tmp");
    std::fs::create_dir_all(&base).unwrap();
    let dir = tempfile::tempdir_in(base).unwrap();
    let (store, _) = AppSettingsStore::load(dir.path(), Timestamp::now());
    let service = AiService::new(
        Arc::new(Mutex::new(store)),
        Arc::new(MemoryKeyStore::new(key_store)),
        Origins::test_server(origin).unwrap(),
    );
    (service, dir)
}

fn enable(service: &AiService, provider: AiProvider, model: Option<&str>) {
    let mut models = AiModels::default();
    match provider {
        AiProvider::Claude => models.claude = model.map(str::to_owned),
        AiProvider::Openai => models.openai = model.map(str::to_owned),
        AiProvider::Gemini => models.gemini = model.map(str::to_owned),
    }
    service
        .set_settings(AiSettings {
            enabled: true,
            provider,
            models,
        })
        .unwrap();
}

fn question(text: &str) -> AiPrepareRequest {
    AiPrepareRequest {
        history: Vec::new(),
        question: AiQuestion {
            text: text.to_owned(),
            attachment: None,
        },
    }
}

/// Request line, headers (in order) and body of a raw request.
fn split(raw: &[u8]) -> (String, Vec<(String, String)>, Vec<u8>) {
    let end = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    let head = String::from_utf8(raw[..end].to_vec()).unwrap();
    let mut lines = head.split("\r\n");
    let line = lines.next().unwrap().to_owned();
    let headers = lines
        .map(|line| {
            let (name, value) = line.split_once(": ").unwrap();
            (name.to_owned(), value.to_owned())
        })
        .collect();
    (line, headers, raw[end + 4..].to_vec())
}

const CLAUDE_ANSWER: &str = r#"{"model":"claude-opus-5-6","stop_reason":"end_turn","content":[{"type":"text","text":"Ja, ein Haiku."}]}"#;

#[tokio::test]
async fn sends_exactly_the_previewed_bytes() {
    let server = serve(vec![json(200, CLAUDE_ANSWER)]);
    let (service, _dir) = service(&server.origin, true);
    enable(&service, AiProvider::Claude, None);
    service
        .set_key(AiProvider::Claude, "sk-test-123".to_owned())
        .await
        .unwrap();
    let request = AiPrepareRequest {
        history: vec![AiExchange {
            question: AiQuestion {
                text: "Was ist ein Haiku?".to_owned(),
                attachment: None,
            },
            answer: "Ein kurzes Gedicht.".to_owned(),
        }],
        question: AiQuestion {
            text: "Ist das eins? „Übung“ ✓".to_owned(),
            attachment: Some(AiAttachment {
                kind: AiAttachmentKind::Selection,
                text: "Alter Teich,\nein Frosch springt hinein".to_owned(),
            }),
        },
    };
    let preview = service.prepare(&request, Locale::De).await.unwrap();
    assert_eq!(preview.provider, AiProvider::Claude);
    assert_eq!(preview.model.as_deref(), Some("claude-opus-5-6"));
    assert!(preview.fallbacks);
    assert_eq!(preview.messages.len(), 3);
    assert_eq!(
        preview.messages[2].parts,
        [
            "Markierter Text:\n\nAlter Teich,\nein Frosch springt hinein",
            "Ist das eins? „Übung“ ✓"
        ]
    );
    assert!(preview.headers.iter().all(|h| !h.value.contains("sk-test")));

    let result = service.send(&preview.token).await.unwrap();
    assert_eq!(
        result,
        AiResult::Answer {
            text: "Ja, ein Haiku.".to_owned(),
            model: Some("claude-opus-5-6".to_owned()),
            truncated: false,
        }
    );

    let requests = server.requests();
    assert_eq!(requests.len(), 1);
    let (line, headers, body) = split(&requests[0]);
    let path = preview.url.strip_prefix(&server.origin).unwrap();
    assert_eq!(line, format!("POST {path} HTTP/1.1"));
    assert_eq!(path, "/v1/messages");
    let expected: Vec<(String, String)> = preview
        .headers
        .iter()
        .map(|header| {
            let value = if header.name == "x-api-key" {
                "sk-test-123".to_owned()
            } else {
                header.value.clone()
            };
            (header.name.clone(), value)
        })
        .collect();
    assert_eq!(headers, expected, "headers sent differ from the preview");
    assert_eq!(
        body,
        preview.body.as_bytes(),
        "body sent differs from the preview"
    );
}

#[tokio::test]
async fn model_lists_send_only_the_key() {
    let server = serve(vec![json(
        200,
        r#"{"models":[{"name":"models/gemini-b","supportedGenerationMethods":["generateContent"]},{"name":"models/gemini-a","supportedGenerationMethods":["generateContent"]}]}"#,
    )]);
    let (service, _dir) = service(&server.origin, true);
    enable(&service, AiProvider::Gemini, None);
    service
        .set_key(AiProvider::Gemini, "g-key".to_owned())
        .await
        .unwrap();
    let preview = service.prepare_models(AiProvider::Gemini).await.unwrap();
    assert_eq!(preview.kind, AiRequestKind::Models);
    assert_eq!(preview.body, "");
    let result = service.send(&preview.token).await.unwrap();
    assert_eq!(
        result,
        AiResult::Models {
            provider: AiProvider::Gemini,
            models: vec!["gemini-a".to_owned(), "gemini-b".to_owned()],
        }
    );
    let (line, headers, body) = split(&server.requests()[0]);
    assert_eq!(line, "GET /v1beta/models?pageSize=1000 HTTP/1.1");
    let names: Vec<&str> = headers.iter().map(|(name, _)| name.as_str()).collect();
    assert_eq!(names, ["host", "accept", "x-goog-api-key"]);
    assert_eq!(headers[2].1, "g-key");
    assert!(body.is_empty());
}

#[tokio::test]
async fn everything_is_refused_while_switched_off() {
    let (service, _dir) = service("http://127.0.0.1:9", true);
    assert!(!service.enabled());
    let disabled = |result: Result<(), CommandError>| {
        assert_eq!(result.unwrap_err().code, ErrorCode::AiDisabled);
    };
    disabled(service.key_status().await.map(|_| ()));
    disabled(
        service
            .set_key(AiProvider::Claude, "k".to_owned())
            .await
            .map(|_| ()),
    );
    disabled(service.delete_key(AiProvider::Claude).await.map(|_| ()));
    disabled(
        service
            .prepare(&question("Hallo?"), Locale::De)
            .await
            .map(|_| ()),
    );
    disabled(service.prepare_models(AiProvider::Claude).await.map(|_| ()));
    disabled(service.send("token").await.map(|_| ()));
    disabled(service.discard("token"));
}

#[tokio::test]
async fn settings_live_in_settings_json_without_the_key() {
    let (service, dir) = service("http://127.0.0.1:9", true);
    enable(&service, AiProvider::Openai, Some("gpt-test"));
    service
        .set_key(AiProvider::Openai, "sk-secret-value".to_owned())
        .await
        .unwrap();
    let text = std::fs::read_to_string(dir.path().join("settings.json")).unwrap();
    assert!(!text.contains("sk-secret-value"));
    let saved: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(
        saved["ai"],
        serde_json::json!({
            "enabled": true,
            "provider": "openai",
            "models": { "claude": null, "openai": "gpt-test", "gemini": null }
        })
    );
    assert_eq!(
        service.settings().model(AiProvider::Openai).as_deref(),
        Some("gpt-test")
    );
    assert_eq!(
        service.settings().model(AiProvider::Claude).as_deref(),
        Some("claude-opus-5-6")
    );
    assert_eq!(service.settings().model(AiProvider::Gemini), None);
    // Damaged settings mean: switched off.
    assert_eq!(
        AiSettings::from_value(Some(&serde_json::json!({ "enabled": "yes" }))),
        AiSettings::default()
    );
    assert_eq!(AiSettings::from_value(None), AiSettings::default());
}

#[tokio::test]
async fn keys_need_a_key_store() {
    let (service, _dir) = service("http://127.0.0.1:9", false);
    enable(&service, AiProvider::Claude, None);
    let status = service.key_status().await.unwrap();
    assert_eq!(status.store, AiKeyStoreState::Unavailable);
    assert!(status.saved.is_empty());
    let error = service
        .set_key(AiProvider::Claude, "k".to_owned())
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::AiKeyStoreUnavailable);
    let error = service
        .prepare(&question("Hallo?"), Locale::De)
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::AiKeyStoreUnavailable);
}

#[tokio::test]
async fn a_question_needs_a_key_and_a_model() {
    let (service, _dir) = service("http://127.0.0.1:9", true);
    enable(&service, AiProvider::Claude, None);
    let error = service
        .prepare(&question("Hallo?"), Locale::De)
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::AiKeyMissing);
    enable(&service, AiProvider::Gemini, None);
    service
        .set_key(AiProvider::Gemini, "g".to_owned())
        .await
        .unwrap();
    let error = service
        .prepare(&question("Hallo?"), Locale::De)
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::AiModelMissing);
    let status = service.delete_key(AiProvider::Gemini).await.unwrap();
    assert_eq!(status.saved, Vec::<AiProvider>::new());
}

#[tokio::test]
async fn a_token_works_once_and_only_in_time() {
    let server = serve(vec![json(200, CLAUDE_ANSWER)]);
    let (mut service, _dir) = service(&server.origin, true);
    enable(&service, AiProvider::Claude, None);
    service
        .set_key(AiProvider::Claude, "k".to_owned())
        .await
        .unwrap();
    let preview = service
        .prepare(&question("Hallo?"), Locale::En)
        .await
        .unwrap();
    service.send(&preview.token).await.unwrap();
    let error = service.send(&preview.token).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::AiRequestExpired);
    assert_eq!(server.requests().len(), 1);

    // A discarded preview cannot be sent.
    let preview = service
        .prepare(&question("Hallo?"), Locale::En)
        .await
        .unwrap();
    service.discard(&preview.token).unwrap();
    assert_eq!(
        service.send(&preview.token).await.unwrap_err().code,
        ErrorCode::AiRequestExpired
    );

    // Switching off drops prepared requests.
    let preview = service
        .prepare(&question("Hallo?"), Locale::En)
        .await
        .unwrap();
    service
        .set_settings(AiSettings {
            enabled: false,
            ..service.settings()
        })
        .unwrap();
    enable(&service, AiProvider::Claude, None);
    assert_eq!(
        service.send(&preview.token).await.unwrap_err().code,
        ErrorCode::AiRequestExpired
    );

    // Expired.
    service.token_lifetime = Duration::ZERO;
    let preview = service
        .prepare(&question("Hallo?"), Locale::En)
        .await
        .unwrap();
    assert_eq!(
        service.send(&preview.token).await.unwrap_err().code,
        ErrorCode::AiRequestExpired
    );
    assert_eq!(server.requests().len(), 1);
}

#[tokio::test]
async fn provider_errors_become_understandable_codes() {
    let server = serve(vec![
        json(
            401,
            r#"{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}"#,
        ),
        json(429, r#"{"error":{"type":"rate_limit_error"}}"#),
        json(200, r#"{"stop_reason":"refusal","content":[]}"#),
        json(
            200,
            r#"{"stop_reason":"max_tokens","content":[{"type":"text","text":"Halb"}]}"#,
        ),
        json(200, "not json"),
    ]);
    let (service, _dir) = service(&server.origin, true);
    enable(&service, AiProvider::Claude, None);
    service
        .set_key(AiProvider::Claude, "k".to_owned())
        .await
        .unwrap();
    let send = async || {
        let preview = service
            .prepare(&question("Hallo?"), Locale::En)
            .await
            .unwrap();
        service.send(&preview.token).await
    };
    let error = send().await.unwrap_err();
    assert_eq!(error.code, ErrorCode::AiKeyInvalid);
    assert_eq!(error.details.unwrap()["status"], "401");
    assert_eq!(send().await.unwrap_err().code, ErrorCode::AiLimitReached);
    assert_eq!(send().await.unwrap_err().code, ErrorCode::AiRefused);
    assert_eq!(
        send().await.unwrap(),
        AiResult::Answer {
            text: "Halb".to_owned(),
            model: None,
            truncated: true,
        }
    );
    assert_eq!(send().await.unwrap_err().code, ErrorCode::AiResponseInvalid);
}

#[tokio::test]
async fn answers_over_the_size_limit_are_refused() {
    let server = serve(vec![Reply::Http(format!(
        "HTTP/1.1 200 OK\r\ncontent-length: {}\r\n\r\n",
        transport::MAX_RESPONSE_BYTES + 1
    ))]);
    let (service, _dir) = service(&server.origin, true);
    enable(&service, AiProvider::Claude, None);
    service
        .set_key(AiProvider::Claude, "k".to_owned())
        .await
        .unwrap();
    let preview = service
        .prepare(&question("Hallo?"), Locale::En)
        .await
        .unwrap();
    let error = service.send(&preview.token).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::AiResponseTooLarge);
}

#[tokio::test]
async fn no_server_means_no_connection() {
    // Bound and closed again: nothing listens there.
    let origin = {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        format!("http://{}", listener.local_addr().unwrap())
    };
    let (service, _dir) = service(&origin, true);
    enable(&service, AiProvider::Claude, None);
    service
        .set_key(AiProvider::Claude, "k".to_owned())
        .await
        .unwrap();
    let preview = service
        .prepare(&question("Hallo?"), Locale::En)
        .await
        .unwrap();
    let error = service.send(&preview.token).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::AiConnectionFailed);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_running_request_can_be_cancelled() {
    let server = serve(vec![Reply::Hang]);
    let (service, _dir) = service(&server.origin, true);
    enable(&service, AiProvider::Claude, None);
    service
        .set_key(AiProvider::Claude, "k".to_owned())
        .await
        .unwrap();
    let service = Arc::new(service);
    let first = service
        .prepare(&question("Eins?"), Locale::En)
        .await
        .unwrap();
    let second = service
        .prepare(&question("Zwei?"), Locale::En)
        .await
        .unwrap();
    let running = Arc::clone(&service);
    let task = tokio::spawn(async move { running.send(&first.token).await });
    for _ in 0..200 {
        if !server.requests().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    assert_eq!(server.requests().len(), 1);
    assert!(service.is_running());
    // One request at a time.
    assert_eq!(
        service.send(&second.token).await.unwrap_err().code,
        ErrorCode::AiBusy
    );
    assert!(service.cancel());
    let error = task.await.unwrap().unwrap_err();
    assert_eq!(error.code, ErrorCode::AiCancelled);
    assert!(!service.is_running());
    assert!(!service.cancel());
}

/// A key store that waits for the user, as an unlock dialog of the system.
struct WaitingKeyStore {
    asked: std::sync::Barrier,
    answered: std::sync::Barrier,
}

impl KeyStore for WaitingKeyStore {
    fn check(&self) -> Result<(), KeyStoreError> {
        Ok(())
    }
    fn has(&self, _: AiProvider) -> Result<bool, KeyStoreError> {
        Ok(true)
    }
    fn get(&self, _: AiProvider) -> Result<Option<String>, KeyStoreError> {
        self.asked.wait();
        self.answered.wait();
        Ok(Some("k".to_owned()))
    }
    fn set(&self, _: AiProvider, _: &str) -> Result<(), KeyStoreError> {
        Ok(())
    }
    fn delete(&self, _: AiProvider) -> Result<(), KeyStoreError> {
        Ok(())
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_request_cancelled_while_its_key_is_read_is_never_sent() {
    let server = serve(vec![json(200, "{}")]);
    let (mut service, _dir) = service(&server.origin, true);
    let keys = Arc::new(WaitingKeyStore {
        asked: std::sync::Barrier::new(2),
        answered: std::sync::Barrier::new(2),
    });
    service.keys = Arc::clone(&keys) as Arc<dyn KeyStore>;
    enable(&service, AiProvider::Claude, None);
    let service = Arc::new(service);
    let preview = service
        .prepare(&question("Eins?"), Locale::En)
        .await
        .unwrap();
    let running = Arc::clone(&service);
    let task = tokio::spawn(async move { running.send(&preview.token).await });
    keys.asked.wait();
    assert!(service.cancel());
    keys.answered.wait();
    let error = task.await.unwrap().unwrap_err();
    assert_eq!(error.code, ErrorCode::AiCancelled);
    assert!(!service.is_running());
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(server.requests().is_empty());
}

#[tokio::test]
async fn questions_are_checked() {
    let long = "x".repeat(MAX_QUESTION_CHARS + 1);
    assert_eq!(
        question("  ").validate().unwrap_err().code,
        ErrorCode::InvalidInput
    );
    assert_eq!(
        question(&long).validate().unwrap_err().code,
        ErrorCode::InvalidInput
    );
    let mut request = question("Hallo?");
    request.question.attachment = Some(AiAttachment {
        kind: AiAttachmentKind::Document,
        text: "y".repeat(MAX_ATTACHMENT_CHARS + 1),
    });
    assert_eq!(
        request.validate().unwrap_err().code,
        ErrorCode::InvalidInput
    );
    request.question.attachment = Some(AiAttachment {
        kind: AiAttachmentKind::Document,
        text: "y".repeat(MAX_ATTACHMENT_CHARS),
    });
    request.validate().unwrap();
    // Five full documents are more than a conversation may carry.
    request.history = (0..5)
        .map(|_| AiExchange {
            question: request.question.clone(),
            answer: "z".to_owned(),
        })
        .collect();
    request.validate().unwrap();
    assert_eq!(
        request.conversation(Locale::En).unwrap_err().code,
        ErrorCode::AiConversationTooLong
    );
    let turn = question("Frage").question;
    let with_document = AiQuestion {
        attachment: Some(AiAttachment {
            kind: AiAttachmentKind::Document,
            text: "Inhalt".to_owned(),
        }),
        ..turn
    };
    assert_eq!(
        with_document.turn(Locale::En).parts,
        ["Current document:\n\nInhalt", "Frage"]
    );
}

#[test]
fn keys_and_test_servers_are_checked() {
    assert!(is_key("sk-ant-api03-abc_DEF"));
    assert!(!is_key(""));
    assert!(!is_key("with space"));
    assert!(!is_key("zeile\n"));
    assert!(!is_key(&"k".repeat(MAX_KEY_CHARS + 1)));
    assert!(Origins::test_server("http://127.0.0.1:4100").is_some());
    assert!(Origins::test_server("https://127.0.0.1:4100").is_none());
    assert!(Origins::test_server("http://localhost:4100").is_none());
    assert!(Origins::test_server("http://127.0.0.1:41/x").is_none());
    assert_eq!(
        Origins::providers().of(AiProvider::Openai),
        "https://api.openai.com"
    );
    assert!(!Origins::providers().is_test_server());
}

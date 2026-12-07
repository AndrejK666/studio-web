use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use axum::extract::State;
use axum::http::Uri;
use axum::response::{IntoResponse, Response};
use axum::{Form, Json, Router};
use serde_json::{Value, json};

use super::*;

const TOKEN: &str = "vam-t0ken";

/// A fake V/AM: what each call was sent, and what each method answers.
#[derive(Default)]
struct Fake {
    calls: Vec<(String, BTreeMap<String, String>)>,
    answers: BTreeMap<String, Value>,
}

type Shared = Arc<Mutex<Fake>>;

async fn handle(
    State(fake): State<Shared>,
    uri: Uri,
    Form(form): Form<BTreeMap<String, String>>,
) -> Response {
    let path = uri.path().to_owned();
    let mut fake = fake.lock().unwrap();
    fake.calls.push((path.clone(), form.clone()));
    if form.get("session").map(String::as_str) != Some(TOKEN) {
        return Json(json!({ "result": 702, "error": "session [xxx] is not valid" }))
            .into_response();
    }
    match fake.answers.get(&path) {
        Some(answer) => Json(answer.clone()).into_response(),
        None => Json(json!({ "result": 99, "error": "no such method" })).into_response(),
    }
}

async fn serve(answers: &[(&str, Value)]) -> (String, Shared) {
    let fake = Fake {
        answers: answers
            .iter()
            .map(|(m, v)| (format!("/1.0/{m}"), v.clone()))
            .collect(),
        ..Fake::default()
    };
    let shared: Shared = Arc::new(Mutex::new(fake));
    let app = Router::new().fallback(handle).with_state(shared.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (origin, shared)
}

fn api(origin: &str, token: &str) -> VirtuozzoApi {
    VirtuozzoApi::new(reqwest::Client::new(), &format!("{origin}/"), token.into()).unwrap()
}

#[tokio::test]
async fn who_the_token_is_and_its_environments_are_read_from_their_envelopes() {
    let (origin, fake) = serve(&[
        (
            method::GET_USER_INFO,
            json!({ "result": 0, "email": "ops@acme.example", "login": "acme-ops", "uid": 4711, "extra": [1] }),
        ),
        (
            method::GET_ENVS,
            json!({ "result": 0, "infos": [
                { "env": { "envName": "shop-dev", "appid": "a1b2", "domain": "shop-dev.app.example-provider.com", "status": 1, "displayName": "Shop", "ishaenabled": false }, "nodes": [] },
                { "env": { "envName": "half" } }
            ] }),
        ),
    ])
    .await;
    let vam = api(&origin, TOKEN);
    let me = vam.user_info().await.unwrap();
    assert_eq!(me.login, "acme-ops");
    assert_eq!(me.email, "ops@acme.example");
    assert_eq!(me.uid.as_deref(), Some("4711"));
    assert_eq!(me.who(), "acme-ops");

    let envs = vam.environments().await.unwrap();
    assert_eq!(envs.len(), 2);
    assert_eq!(
        envs[0],
        VamEnvironment {
            name: "shop-dev".into(),
            appid: "a1b2".into(),
            domain: "shop-dev.app.example-provider.com".into(),
            display_name: "Shop".into(),
            status: 1,
        }
    );
    assert_eq!(envs[1].name, "half", "a missing field is its default");

    let calls = fake.lock().unwrap().calls.clone();
    assert_eq!(
        calls.iter().map(|(p, _)| p.as_str()).collect::<Vec<_>>(),
        [
            "/1.0/users/account/rest/getuserinfo",
            "/1.0/environment/control/rest/getenvs"
        ]
    );
    for (_, form) in &calls {
        assert_eq!(form.get("session").map(String::as_str), Some(TOKEN));
    }
}

#[tokio::test]
async fn a_non_zero_result_is_an_error_naming_the_method_and_vams_words() {
    let (origin, _) = serve(&[(method::GET_ENVS, json!({ "result": 0, "infos": [] }))]).await;
    let e = api(&origin, "wrong-token")
        .environments()
        .await
        .unwrap_err()
        .to_string();
    assert!(e.contains(method::GET_ENVS), "{e}");
    assert!(e.contains("result 702"), "{e}");
    assert!(e.contains("session [xxx] is not valid"), "{e}");
    assert!(
        !e.contains("wrong-token"),
        "the token is never in an error: {e}"
    );
}

#[tokio::test]
async fn the_write_calls_send_their_parameters_form_encoded() {
    let ok = json!({ "result": 0 });
    let (origin, fake) = serve(&[
        (method::INSTALL, ok.clone()),
        (method::REDEPLOY_BY_GROUP, ok.clone()),
        (method::ADD_ENV_VARS, ok.clone()),
        (method::DELETE_ENV, ok.clone()),
        (
            method::GET_ENV_INFO,
            json!({ "result": 0, "env": { "status": 1 } }),
        ),
    ])
    .await;
    let vam = api(&origin, TOKEN);
    let manifest = json!({ "type": "install", "name": "shop-dev" });
    vam.install(&manifest, "shop-dev", "Shop", "eu-1", "Studio/acme")
        .await
        .unwrap();
    vam.redeploy_group("shop-dev", "api", "1.2.3")
        .await
        .unwrap();
    vam.add_env_vars(
        "shop-dev",
        "api",
        &BTreeMap::from([("A".to_owned(), "1".to_owned())]),
    )
    .await
    .unwrap();
    vam.delete_env("shop-dev").await.unwrap();
    let info = vam.environment("shop-dev").await.unwrap();
    assert_eq!(info["env"]["status"], 1);

    let calls = fake.lock().unwrap().calls.clone();
    let (path, install) = &calls[0];
    assert_eq!(path, "/1.0/marketplace/jps/rest/install");
    assert_eq!(
        serde_json::from_str::<Value>(&install["jps"]).unwrap(),
        manifest
    );
    assert_eq!(install["envName"], "shop-dev");
    assert_eq!(install["displayName"], "Shop");
    assert_eq!(install["region"], "eu-1");
    assert_eq!(install["envGroups"], "Studio/acme");
    let (path, redeploy) = &calls[1];
    assert_eq!(
        path,
        "/1.0/environment/control/rest/redeploycontainersbygroup"
    );
    assert_eq!(redeploy["nodeGroup"], "api");
    assert_eq!(redeploy["tag"], "1.2.3");
    let (path, vars) = &calls[2];
    assert_eq!(path, "/1.0/environment/control/rest/addcontainerenvvars");
    assert_eq!(vars["vars"], r#"{"A":"1"}"#);
    assert_eq!(calls[3].0, "/1.0/environment/control/rest/deleteenv");
    assert_eq!(calls[4].0, "/1.0/environment/control/rest/getenvinfo");
}

#[test]
fn an_answer_that_is_no_envelope_is_an_error() {
    let ok = reqwest::StatusCode::OK;
    assert!(
        envelope("m", ok, "<html>")
            .unwrap_err()
            .to_string()
            .contains("no JSON")
    );
    assert!(
        envelope("m", ok, "{}")
            .unwrap_err()
            .to_string()
            .contains("no result")
    );
    let e = envelope("m", reqwest::StatusCode::BAD_GATEWAY, r#"{"result":0}"#).unwrap_err();
    assert!(e.to_string().contains("502"), "{e}");
    let e = envelope("m", ok, r#"{"result":11}"#).unwrap_err();
    assert!(e.to_string().contains("no reason given"), "{e}");
}

#[test]
fn the_token_is_never_printed_and_is_required() {
    let vam = VirtuozzoApi::new(
        reqwest::Client::new(),
        "https://app.example-provider.com/",
        TOKEN.into(),
    )
    .unwrap();
    assert!(!format!("{vam:?}").contains(TOKEN));
    assert_eq!(
        vam.url(method::GET_ENVS),
        "https://app.example-provider.com/1.0/environment/control/rest/getenvs"
    );
    assert!(VirtuozzoApi::new(reqwest::Client::new(), "https://x", " ".into()).is_err());
    assert!(VirtuozzoApi::new(reqwest::Client::new(), "app.example.com", "t".into()).is_err());
}

#[test]
fn an_account_is_named_by_login_then_email_then_id() {
    let mut a = Account {
        uid: Some("7".into()),
        ..Account::default()
    };
    assert_eq!(a.who(), "uid 7");
    a.email = "e@x".into();
    assert_eq!(a.who(), "e@x");
    a.login = "l".into();
    assert_eq!(a.who(), "l");
}

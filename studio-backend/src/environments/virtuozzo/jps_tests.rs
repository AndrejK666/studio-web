use std::collections::BTreeMap;

use super::super::super::research_app::{Inputs, PortSpec, VolumeSpec, application_of};
use super::*;

/// The same rendered chart `research_app`'s tests read: studio-web's own
/// product, profile `prod`.
const STUDIO_WEB: &str = include_str!("../testdata/studio-web-prod.rendered.yaml");

fn service(name: &str, image: &str) -> ServiceSpec {
    ServiceSpec {
        name: name.into(),
        image: image.into(),
        command: Vec::new(),
        args: Vec::new(),
        ports: Vec::new(),
        env: BTreeMap::new(),
        secret_env: BTreeMap::new(),
        files: Vec::new(),
        scratch: Vec::new(),
        run_as: None,
        volumes: Vec::new(),
        replicas: 1,
        hardware: None,
        health: None,
        database: false,
    }
}

fn target() -> VirtuozzoTarget {
    VirtuozzoTarget {
        region: "eu-1".into(),
        env_group: "Studio/acme".into(),
        name_prefix: "dev".into(),
    }
}

/// A gateway that calls an API by name, and the API's database.
fn shop() -> Application {
    let mut gateway = service("API_Gateway", "ghcr.io/acme/shop/gateway:1.2");
    gateway.command = vec!["gbx-api-gateway".into()];
    gateway.args = vec![
        "--config".into(),
        "/etc/gw.yaml".into(),
        "--banner".into(),
        "it's up".into(),
    ];
    gateway.ports = vec![PortSpec {
        name: "http".into(),
        port: 8087,
        public: true,
    }];
    gateway.env = BTreeMap::from([
        ("API_URL".into(), "http://orders:8080/v1".into()),
        ("MODE".into(), "prod".into()),
    ]);
    gateway.secret_env = BTreeMap::from([
        ("TOKEN".into(), "s3cret".into()),
        ("MODE".into(), "from-secret".into()),
    ]);
    gateway.replicas = 2;
    let mut orders = service("orders", "ghcr.io/acme/shop/orders:1.2");
    orders.env = BTreeMap::from([(
        "DATABASE_HOST".into(),
        "postgres.shop-dev.svc.cluster.local".into(),
    )]);
    let mut postgres = service("postgres", "pgvector/pgvector:pg18");
    postgres.volumes = vec![VolumeSpec {
        name: "data".into(),
        path: "/var/lib/postgresql/data".into(),
        size: "10".into(),
    }];
    postgres.database = true;
    Application {
        services: vec![gateway, orders, postgres],
    }
}

fn pull() -> RegistryPull {
    RegistryPull::new("ghcr.io/acme/", "acme-bot", "ghp_pull")
}

#[test]
fn a_manifest_installs_one_docker_node_per_service() {
    let m = manifest(&shop(), &target(), "dev-shop-web", Some(&pull()));
    assert_eq!(m["type"], "install");
    assert_eq!(m["name"], "dev-shop-web");
    assert_eq!(m["displayName"], "dev-shop-web");
    assert_eq!(m["region"], "eu-1");
    assert_eq!(m["envGroups"], json!(["Studio/acme"]));
    assert_eq!(m["ssl"], true, "a public service: the domain gets SSL");
    let nodes = m["nodes"].as_array().unwrap();
    assert_eq!(nodes.len(), 3);
    for n in nodes {
        assert_eq!(n["nodeType"], "docker");
        assert_eq!(n["fixedCloudlets"], FIXED_CLOUDLETS);
        assert_eq!(n["cloudlets"], FLEXIBLE_CLOUDLETS);
    }
    let gw = &nodes[0];
    assert_eq!(gw["nodeGroup"], "api-gateway", "sanitized for V/AM");
    assert_eq!(gw["displayName"], "API_Gateway");
    assert_eq!(gw["image"], "ghcr.io/acme/shop/gateway:1.2");
    assert_eq!(gw["count"], 2);
    assert_eq!(gw["entrypoint"], "gbx-api-gateway");
    assert_eq!(gw["cmd"], r"--config /etc/gw.yaml --banner 'it'\''s up'");
    assert_eq!(
        gw["env"],
        json!({ "API_URL": "http://orders:8080/v1", "MODE": "from-secret", "TOKEN": "s3cret" }),
        "variables and secret variables in one env, the secret one winning"
    );
    assert_eq!(gw["links"], json!(["orders:orders"]));
    assert!(gw.get("volumes").is_none());
}

#[test]
fn a_service_named_as_a_host_is_linked_under_that_name() {
    let m = manifest(&shop(), &target(), "x", None);
    let nodes = m["nodes"].as_array().unwrap();
    assert_eq!(
        nodes[1]["links"],
        json!(["postgres:postgres"]),
        "postgres.<namespace>.svc.cluster.local names the postgres service"
    );
    assert!(
        nodes[2].get("links").is_none(),
        "the database calls nobody: {}",
        nodes[2]
    );
    assert_eq!(nodes[2]["volumes"], json!(["/var/lib/postgresql/data"]));
}

#[test]
fn only_an_image_under_the_registry_prefix_gets_the_pull_login() {
    let m = manifest(&shop(), &target(), "x", Some(&pull()));
    let nodes = m["nodes"].as_array().unwrap();
    assert_eq!(
        nodes[0]["registry"],
        json!({ "url": "ghcr.io", "user": "acme-bot", "password": "ghp_pull" })
    );
    assert!(nodes[1].get("registry").is_some());
    assert!(
        nodes[2].get("registry").is_none(),
        "the public Postgres image is pulled anonymously"
    );
    let none = manifest(&shop(), &target(), "x", None);
    assert!(none["nodes"][0].get("registry").is_none());
    let other = RegistryPull::new("ghcr.io/acme-other", "u", "p");
    let m = manifest(&shop(), &target(), "x", Some(&other));
    assert!(
        m["nodes"][0].get("registry").is_none(),
        "ghcr.io/acme-other is not a prefix of ghcr.io/acme/…"
    );
    assert!(!format!("{:?}", pull()).contains("ghp_pull"));
}

#[test]
fn an_empty_region_and_group_are_left_to_the_platform() {
    let t = VirtuozzoTarget {
        region: String::new(),
        env_group: String::new(),
        name_prefix: "dev".into(),
    };
    let mut app = shop();
    app.services[0].ports.clear();
    let m = manifest(&app, &t, "x", None);
    assert!(m.get("region").is_none());
    assert!(m.get("envGroups").is_none());
    assert!(m.get("ssl").is_none(), "nothing public, no SSL");
}

#[test]
fn a_service_name_becomes_a_node_group_v_am_takes() {
    assert_eq!(node_group("api-gateway"), "api-gateway");
    assert_eq!(node_group("API_Gateway"), "api-gateway");
    assert_eq!(node_group("  my..svc  "), "my-svc");
    assert_eq!(node_group("9lives"), "n-9lives");
    assert_eq!(node_group(&"a".repeat(40)).len(), 32);
    let mut app = shop();
    app.services[1].name = "api.gateway".into();
    let m = manifest(&app, &target(), "x", None);
    assert_eq!(m["nodes"][0]["nodeGroup"], "api-gateway");
    assert_eq!(
        m["nodes"][1]["nodeGroup"], "api-gateway-2",
        "two names that sanitize alike stay apart"
    );
}

#[test]
fn studio_webs_own_chart_is_its_host_and_a_postgres_linked_by_name() {
    let no_secret = |_: &str, _: &str| None;
    let password = |host: &str| format!("pw-{host}");
    let app = application_of(
        STUDIO_WEB,
        &Inputs {
            hardware: None,
            secret: &no_secret,
            database_password: &password,
            database_image: "pgvector/pgvector:pg18",
            namespace: "studio-web-prod",
        },
    )
    .expect("the chart reads");
    let m = manifest(
        &app,
        &target(),
        "dev-studio-web",
        Some(&RegistryPull::new("ghcr.io/acme", "u", "p")),
    );
    let nodes = m["nodes"].as_array().unwrap();
    let groups: Vec<&str> = nodes
        .iter()
        .map(|n| n["nodeGroup"].as_str().unwrap())
        .collect();
    assert_eq!(groups, ["api-gateway", "postgres"]);
    assert_eq!(nodes[0]["image"], "gbx-api-gateway:0.1.0");
    assert_eq!(nodes[0]["entrypoint"], "gbx-api-gateway");
    assert_eq!(nodes[0]["cmd"], "--config /etc/gearbox/api-gateway.yaml");
    assert_eq!(
        nodes[0]["links"],
        json!(["postgres:postgres", "postgres:svc-postgres"]),
        "the host's configuration names postgres, and Research's svc-postgres once readdressed: both resolve"
    );
    assert!(
        nodes[0].get("registry").is_none(),
        "an image as generated is not under the registry prefix"
    );
    assert_eq!(m["ssl"], true, "the REST port is public");
}

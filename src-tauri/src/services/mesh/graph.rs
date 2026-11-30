//! The Mesh as one network (section 15, ADR 0029, which replaces the views
//! of ADR 0022): every document, medium and subnet is a node; references
//! (internal links, media in a text) and confirmed connections are edges.
//! Memberships are sent with each element ([`MeshNode::subnet_ids`], the
//! primary subnet first) and the parent of a subnet with the subnet: the
//! interface colours an element by its primary subnet and pulls it towards
//! its subnets, without an edge per membership in the answer.
//!
//! At most [`MAX_NETWORK_NODES`] nodes are sent: subnets first, then the
//! elements with the most edges. The rest is counted in
//! [`MeshGraph::hidden`].

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::database::mesh::{ConnectionRow, ElementRow, MemberRow, PositionRow, SubnetNodeRow};

/// Nodes drawn at most (section 6: 30 frames per second while zooming and
/// panning; measured with the reference library, ADR 0029).
pub const MAX_NETWORK_NODES: usize = 20_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum MeshNodeKind {
    Document,
    Media,
    Subnet,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MeshNode {
    pub id: String,
    pub kind: MeshNodeKind,
    /// `image`, `pdf` or `attachment` for a medium.
    pub media_kind: Option<String>,
    pub title: String,
    /// Colour token or `#rrggbb` of a subnet.
    pub color: Option<String>,
    pub archived: bool,
    /// The subnets of an element, the primary one first; the parent of a
    /// subnet (empty at the top).
    pub subnet_ids: Vec<String>,
    /// Elements in a subnet and below it.
    pub count: u32,
    /// Tags of a document or medium (section 15: tags are a filter and a
    /// highlight, not edges).
    pub tag_ids: Vec<String>,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub pinned: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum MeshEdgeKind {
    /// Drawn by the user; stored.
    Manual,
    /// An accepted suggestion; stored.
    Similarity,
    /// An internal link or a medium in a document; derived, directed.
    Reference,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MeshEdge {
    pub id: String,
    pub source: String,
    pub target: String,
    pub kind: MeshEdgeKind,
    /// The stored connection behind a manual or accepted edge.
    pub connection_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MeshGraph {
    pub nodes: Vec<MeshNode>,
    pub edges: Vec<MeshEdge>,
    /// Nodes left out over [`MAX_NETWORK_NODES`].
    pub hidden: u32,
}

/// Everything the network is built from.
#[derive(Debug, Default)]
pub struct MeshData {
    pub elements: Vec<ElementRow>,
    pub subnets: Vec<SubnetNodeRow>,
    pub members: Vec<MemberRow>,
    pub references: Vec<(String, String)>,
    pub connections: Vec<ConnectionRow>,
    /// (element, tag).
    pub tags: Vec<(String, String)>,
}

fn connection_kind(kind: &str) -> MeshEdgeKind {
    if kind == "similarity" {
        MeshEdgeKind::Similarity
    } else {
        MeshEdgeKind::Manual
    }
}

fn kind_name(kind: MeshEdgeKind) -> &'static str {
    match kind {
        MeshEdgeKind::Manual => "manual",
        MeshEdgeKind::Similarity => "similarity",
        MeshEdgeKind::Reference => "reference",
    }
}

/// Builds the network with at most `limit` nodes. `positions` are the
/// stored ones; a position of a node that is not drawn is ignored.
pub fn build(data: &MeshData, positions: &[PositionRow], limit: usize) -> MeshGraph {
    let subnet_ids: HashSet<&str> = data.subnets.iter().map(|s| s.id.as_str()).collect();
    let element_ids: HashSet<&str> = data.elements.iter().map(|e| e.id.as_str()).collect();
    let exists = |id: &str| subnet_ids.contains(id) || element_ids.contains(id);

    // Edges between existing nodes; a link to itself is left out.
    let mut edges: Vec<MeshEdge> = Vec::new();
    for (from, to) in &data.references {
        if from != to && exists(from) && exists(to) {
            edges.push(MeshEdge {
                id: format!("reference:{from}:{to}"),
                source: from.clone(),
                target: to.clone(),
                kind: MeshEdgeKind::Reference,
                connection_id: None,
            });
        }
    }
    for connection in &data.connections {
        if exists(&connection.node_a) && exists(&connection.node_b) {
            let kind = connection_kind(&connection.kind);
            edges.push(MeshEdge {
                id: format!(
                    "{}:{}:{}",
                    kind_name(kind),
                    connection.node_a,
                    connection.node_b
                ),
                source: connection.node_a.clone(),
                target: connection.node_b.clone(),
                kind,
                connection_id: Some(connection.id.clone()),
            });
        }
    }

    // Memberships, primary first, then in the order they were made.
    let mut memberships: HashMap<&str, Vec<&str>> = HashMap::new();
    for member in data.members.iter().filter(|m| m.is_primary) {
        if subnet_ids.contains(member.subnet_id.as_str()) {
            memberships
                .entry(member.element_id.as_str())
                .or_default()
                .push(member.subnet_id.as_str());
        }
    }
    for member in data.members.iter().filter(|m| !m.is_primary) {
        if subnet_ids.contains(member.subnet_id.as_str()) {
            memberships
                .entry(member.element_id.as_str())
                .or_default()
                .push(member.subnet_id.as_str());
        }
    }

    // Elements in a subnet and below it.
    let parents: HashMap<&str, Option<&str>> = data
        .subnets
        .iter()
        .map(|s| (s.id.as_str(), s.parent_id.as_deref()))
        .collect();
    let mut counts: HashMap<&str, u32> = HashMap::new();
    for element in &data.elements {
        let mut counted: HashSet<&str> = HashSet::new();
        for &subnet in memberships.get(element.id.as_str()).into_iter().flatten() {
            let mut current = Some(subnet);
            while let Some(id) = current {
                if !counted.insert(id) {
                    break;
                }
                *counts.entry(id).or_default() += 1;
                current = parents.get(id).copied().flatten();
            }
        }
    }

    // What is drawn: subnets first, then the elements with the most edges
    // (ties in the order of the elements).
    let mut degree: HashMap<&str, u32> = HashMap::new();
    for edge in &edges {
        *degree.entry(edge.source.as_str()).or_default() += 1;
        *degree.entry(edge.target.as_str()).or_default() += 1;
    }
    let total = data.subnets.len() + data.elements.len();
    let room = limit.saturating_sub(data.subnets.len());
    let mut chosen: HashSet<&str> = data
        .subnets
        .iter()
        .take(limit)
        .map(|s| s.id.as_str())
        .collect();
    if data.elements.len() > room {
        let mut ranked: Vec<(usize, &ElementRow)> = data.elements.iter().enumerate().collect();
        ranked.sort_by_key(|(order, element)| {
            (
                std::cmp::Reverse(degree.get(element.id.as_str()).copied().unwrap_or(0)),
                *order,
            )
        });
        chosen.extend(ranked.iter().take(room).map(|(_, e)| e.id.as_str()));
    } else {
        chosen.extend(data.elements.iter().map(|e| e.id.as_str()));
    }

    let mut tags: HashMap<&str, Vec<String>> = HashMap::new();
    for (element, tag) in &data.tags {
        tags.entry(element.as_str()).or_default().push(tag.clone());
    }
    let by_node: HashMap<&str, &PositionRow> =
        positions.iter().map(|p| (p.node_id.as_str(), p)).collect();
    let place = |node: &mut MeshNode| {
        if let Some(position) = by_node.get(node.id.as_str()) {
            node.x = Some(position.x);
            node.y = Some(position.y);
            node.pinned = position.pinned;
        }
    };

    let mut nodes: Vec<MeshNode> = Vec::with_capacity(chosen.len());
    for subnet in data
        .subnets
        .iter()
        .filter(|s| chosen.contains(s.id.as_str()))
    {
        let mut node = MeshNode {
            id: subnet.id.clone(),
            kind: MeshNodeKind::Subnet,
            media_kind: None,
            title: subnet.name.clone(),
            color: Some(subnet.color.clone()),
            archived: false,
            subnet_ids: subnet
                .parent_id
                .iter()
                .filter(|p| chosen.contains(p.as_str()))
                .cloned()
                .collect(),
            count: counts.get(subnet.id.as_str()).copied().unwrap_or(0),
            tag_ids: Vec::new(),
            x: None,
            y: None,
            pinned: false,
        };
        place(&mut node);
        nodes.push(node);
    }
    for element in data
        .elements
        .iter()
        .filter(|e| chosen.contains(e.id.as_str()))
    {
        let mut node = MeshNode {
            id: element.id.clone(),
            kind: if element.is_document {
                MeshNodeKind::Document
            } else {
                MeshNodeKind::Media
            },
            media_kind: (!element.is_document).then(|| element.kind.clone()),
            title: element.title.clone(),
            color: None,
            archived: element.archived,
            subnet_ids: memberships
                .get(element.id.as_str())
                .into_iter()
                .flatten()
                .filter(|s| chosen.contains(*s))
                .map(|s| (*s).to_owned())
                .collect(),
            count: 0,
            tag_ids: tags.remove(element.id.as_str()).unwrap_or_default(),
            x: None,
            y: None,
            pinned: false,
        };
        place(&mut node);
        nodes.push(node);
    }
    edges.retain(|e| chosen.contains(e.source.as_str()) && chosen.contains(e.target.as_str()));
    MeshGraph {
        hidden: u32::try_from(total - nodes.len()).unwrap_or(u32::MAX),
        nodes,
        edges,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn element(id: &str, title: &str) -> ElementRow {
        ElementRow {
            id: id.to_owned(),
            kind: "document".to_owned(),
            title: title.to_owned(),
            archived: false,
            is_document: true,
            import_folder: None,
        }
    }

    fn subnet(id: &str, parent: Option<&str>) -> SubnetNodeRow {
        SubnetNodeRow {
            id: id.to_owned(),
            name: id.to_uppercase(),
            color: "blue".to_owned(),
            parent_id: parent.map(str::to_owned),
        }
    }

    fn member(element: &str, subnet: &str, primary: bool) -> MemberRow {
        MemberRow {
            element_id: element.to_owned(),
            subnet_id: subnet.to_owned(),
            is_primary: primary,
        }
    }

    /// Subnets a > a1, b; documents d1 in a1, d2 in a (and b), d3 in b, d4
    /// without; a medium m in b.
    fn data() -> MeshData {
        let mut medium = element("m", "Bild");
        medium.kind = "image".to_owned();
        medium.is_document = false;
        MeshData {
            elements: vec![
                element("d1", "Eins"),
                element("d2", "Zwei"),
                element("d3", "Drei"),
                element("d4", "Vier"),
                medium,
            ],
            subnets: vec![
                subnet("a", None),
                subnet("a1", Some("a")),
                subnet("b", None),
            ],
            members: vec![
                member("d1", "a1", true),
                member("d2", "b", false),
                member("d2", "a", true),
                member("d3", "b", true),
                member("m", "b", true),
            ],
            references: vec![
                ("d1".to_owned(), "d3".to_owned()),
                ("d2".to_owned(), "d3".to_owned()),
                ("d4".to_owned(), "d1".to_owned()),
                ("d4".to_owned(), "m".to_owned()),
                ("d4".to_owned(), "gone".to_owned()),
            ],
            connections: vec![ConnectionRow {
                id: "c1".to_owned(),
                node_a: "d1".to_owned(),
                node_b: "d2".to_owned(),
                kind: "manual".to_owned(),
                note: None,
                created_at: String::new(),
            }],
            tags: vec![("d1".to_owned(), "t".to_owned())],
        }
    }

    fn ids(graph: &MeshGraph) -> Vec<&str> {
        graph.nodes.iter().map(|n| n.id.as_str()).collect()
    }

    fn node<'a>(graph: &'a MeshGraph, id: &str) -> &'a MeshNode {
        graph.nodes.iter().find(|n| n.id == id).unwrap()
    }

    #[test]
    fn every_element_and_subnet_is_one_node_of_the_network() {
        let graph = build(&data(), &[], MAX_NETWORK_NODES);
        assert_eq!(
            ids(&graph),
            vec!["a", "a1", "b", "d1", "d2", "d3", "d4", "m"]
        );
        assert_eq!(graph.hidden, 0);
        // Memberships with the primary subnet first; a subnet names its parent.
        assert_eq!(node(&graph, "d2").subnet_ids, vec!["a", "b"]);
        assert!(node(&graph, "d4").subnet_ids.is_empty());
        assert_eq!(node(&graph, "a1").subnet_ids, vec!["a"]);
        assert!(node(&graph, "a").subnet_ids.is_empty());
        // Counts include what lies below; an element is counted once.
        assert_eq!(node(&graph, "a").count, 2);
        assert_eq!(node(&graph, "b").count, 3);
        assert_eq!(node(&graph, "m").kind, MeshNodeKind::Media);
        assert_eq!(node(&graph, "m").media_kind.as_deref(), Some("image"));
        assert_eq!(node(&graph, "d1").tag_ids, vec!["t"]);
        assert_eq!(node(&graph, "a").color.as_deref(), Some("blue"));
    }

    #[test]
    fn references_and_connections_are_edges_between_drawn_nodes() {
        let graph = build(&data(), &[], MAX_NETWORK_NODES);
        let edges: Vec<(&str, &str, MeshEdgeKind, Option<&str>)> = graph
            .edges
            .iter()
            .map(|e| {
                (
                    e.source.as_str(),
                    e.target.as_str(),
                    e.kind,
                    e.connection_id.as_deref(),
                )
            })
            .collect();
        assert_eq!(
            edges,
            vec![
                ("d1", "d3", MeshEdgeKind::Reference, None),
                ("d2", "d3", MeshEdgeKind::Reference, None),
                ("d4", "d1", MeshEdgeKind::Reference, None),
                ("d4", "m", MeshEdgeKind::Reference, None),
                ("d1", "d2", MeshEdgeKind::Manual, Some("c1")),
            ]
        );
        let ids: HashSet<&str> = graph.edges.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(ids.len(), graph.edges.len());
    }

    #[test]
    fn over_the_limit_subnets_and_the_best_connected_elements_are_drawn() {
        let graph = build(&data(), &[], 5);
        // Three subnets, then d1 (three edges) and d2 (two, before d3 and d4).
        assert_eq!(ids(&graph), vec!["a", "a1", "b", "d1", "d2"]);
        assert_eq!(graph.hidden, 3);
        let edges: Vec<&str> = graph.edges.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(edges, vec!["manual:d1:d2"]);
        assert_eq!(node(&graph, "d1").subnet_ids, vec!["a1"]);
    }

    #[test]
    fn stored_positions_are_put_on_the_nodes() {
        let positions = [
            PositionRow {
                node_id: "b".to_owned(),
                x: 10.0,
                y: -5.0,
                pinned: true,
            },
            PositionRow {
                node_id: "d3".to_owned(),
                x: 1.0,
                y: 2.0,
                pinned: false,
            },
        ];
        let graph = build(&data(), &positions, MAX_NETWORK_NODES);
        let b = node(&graph, "b");
        assert_eq!((b.x, b.y, b.pinned), (Some(10.0), Some(-5.0), true));
        let d3 = node(&graph, "d3");
        assert_eq!((d3.x, d3.y, d3.pinned), (Some(1.0), Some(2.0), false));
        assert_eq!(node(&graph, "d1").x, None);
    }
}

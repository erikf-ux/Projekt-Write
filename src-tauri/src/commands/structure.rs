//! Subnets, memberships, tags and the structural undo (Phase 7, ADR 0017).
//!
//! Every changing command answers with a [`StructureUpdate`]: all subnets
//! and tags (a few hundred rows; the Explorer redraws from them), the
//! structure of the elements involved, and the next undo and redo step.
//! Memberships and tags work on documents and media alike: the request
//! names the element by `id` and `kind` (`document` if left out; ADR 0019,
//! decision 12).

use serde::{Deserialize, Serialize};
use tauri::State;
use ts_rs::TS;
use uuid::Uuid;

use crate::commands::input::{EmptyRequest, Input, Validate};
use crate::database::structure::{SubnetRow, TagRow};
use crate::error::{CommandError, ErrorCode};
use crate::services::structure::{
    self, ElementKind, ElementStructure, Outcome, Structure, StructureError, UndoHistory, UndoStep,
};
use crate::state::AppState;

/// A subnet (section 16).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SubnetSummary {
    pub id: String,
    pub name: String,
    pub description: String,
    /// A cluster token (`blue`, `green`, `violet`, `orange`, `grey`) or `#rrggbb`.
    pub color: String,
    pub parent_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

impl From<SubnetRow> for SubnetSummary {
    fn from(row: SubnetRow) -> Self {
        Self {
            id: row.id,
            name: row.name,
            description: row.description,
            color: row.color,
            parent_id: row.parent_id,
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }
}

/// A tag (section 13).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TagSummary {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
}

impl From<TagRow> for TagSummary {
    fn from(row: TagRow) -> Self {
        Self {
            id: row.id,
            name: row.name,
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }
}

/// Result of `structure_state`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct StructureState {
    pub subnets: Vec<SubnetSummary>,
    pub tags: Vec<TagSummary>,
    /// Documents with at least one subnet or tag (also in the trash).
    pub documents: ElementPlacements,
    /// Media with at least one subnet or tag (also in the trash).
    pub media: ElementPlacements,
    pub history: UndoHistory,
}

/// Subnets and tags of many elements at once, for the start: an element
/// names its subnets and tags by their position in `subnets` and `tags` of
/// the same answer instead of by id. In the reference library the answer
/// shrinks from 2.8 to 0.8 MB (Phase 22, ADR 0042).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ElementPlacements {
    pub ids: Vec<String>,
    /// For each element: positions in `subnets`, the primary subnet first,
    /// then the others by age.
    pub subnets: Vec<Vec<u32>>,
    /// For each element: positions in `tags`, in the order they were given.
    pub tags: Vec<Vec<u32>>,
}

impl ElementPlacements {
    /// `elements` with their subnet and tag ids replaced by positions in
    /// `subnets` and `tags`. An id missing from them is left out.
    pub fn new(
        elements: Vec<ElementStructure>,
        subnets: &[SubnetSummary],
        tags: &[TagSummary],
    ) -> Self {
        let positions = |ids: &[String], of: &std::collections::HashMap<&str, u32>| -> Vec<u32> {
            ids.iter()
                .filter_map(|id| of.get(id.as_str()).copied())
                .collect()
        };
        let subnet_positions = position_map(subnets.iter().map(|subnet| subnet.id.as_str()));
        let tag_positions = position_map(tags.iter().map(|tag| tag.id.as_str()));
        let mut placements = Self {
            ids: Vec::with_capacity(elements.len()),
            subnets: Vec::with_capacity(elements.len()),
            tags: Vec::with_capacity(elements.len()),
        };
        for element in elements {
            placements
                .subnets
                .push(positions(&element.subnet_ids, &subnet_positions));
            placements
                .tags
                .push(positions(&element.tag_ids, &tag_positions));
            placements.ids.push(element.id);
        }
        placements
    }
}

/// The position of each id in the list.
fn position_map<'a>(ids: impl Iterator<Item = &'a str>) -> std::collections::HashMap<&'a str, u32> {
    ids.enumerate()
        .map(|(position, id)| (id, u32::try_from(position).unwrap_or(u32::MAX)))
        .collect()
}

/// Result of a structural action and of undo and redo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct StructureUpdate {
    pub subnets: Vec<SubnetSummary>,
    pub tags: Vec<TagSummary>,
    /// The documents involved, as they are now.
    pub documents: Vec<ElementStructure>,
    /// The media involved, as they are now.
    pub media: Vec<ElementStructure>,
    pub history: UndoHistory,
    /// What was done (or undone, redone); `None` if nothing changed.
    pub step: Option<UndoStep>,
    /// The subnet or tag created or worked on.
    pub subject_id: Option<String>,
}

fn parse_uuid(field: &str, id: &str, what: &str) -> Result<Uuid, CommandError> {
    Uuid::try_parse(id)
        .ok()
        .filter(|uuid| uuid.hyphenated().to_string() == id)
        .ok_or_else(|| CommandError::invalid_input(field, format!("not a {what} id")))
}

fn parse_optional(
    field: &str,
    id: Option<&String>,
    what: &str,
) -> Result<Option<Uuid>, CommandError> {
    id.map(|id| parse_uuid(field, id, what)).transpose()
}

fn check<T>(result: Result<T, StructureError>) -> Result<(), CommandError> {
    result.map(|_| ()).map_err(structure_error)
}

pub(crate) fn structure_error(error: StructureError) -> CommandError {
    match error {
        StructureError::SubnetNotFound => CommandError::new(ErrorCode::SubnetNotFound),
        StructureError::TagNotFound => CommandError::new(ErrorCode::TagNotFound),
        StructureError::DocumentNotFound | StructureError::InTrash => {
            CommandError::new(ErrorCode::DocumentNotFound)
        }
        StructureError::MediaNotFound => CommandError::new(ErrorCode::MediaNotFound),
        StructureError::NotInTrash => CommandError::invalid_input("id", "not in the trash"),
        StructureError::Cycle => CommandError::new(ErrorCode::SubnetCycle),
        StructureError::SubnetNameTaken { existing } => {
            CommandError::new(ErrorCode::SubnetNameTaken).with_detail("existing", &existing)
        }
        StructureError::TagNameTaken { existing } => {
            CommandError::new(ErrorCode::TagNameTaken).with_detail("existing", &existing)
        }
        StructureError::InvalidName(reason) => CommandError::invalid_input("name", reason),
        StructureError::InvalidDescription(reason) => {
            CommandError::invalid_input("description", reason)
        }
        StructureError::InvalidColor(reason) => CommandError::invalid_input("color", reason),
        StructureError::NotMember => CommandError::invalid_input("subnetId", "not a member"),
        StructureError::SameTag => CommandError::invalid_input("targetId", "same tag"),
        StructureError::Changed => CommandError::new(ErrorCode::StructureChanged),
        StructureError::Database(error) => {
            log::error!("structure database error: {error}");
            CommandError::new(ErrorCode::Database)
        }
    }
}

/// A `.pwrite` taken into the library brings the tags of its envelope
/// (ADR 0017, decision 7). A failure here leaves the document untagged.
pub(crate) async fn take_tags(
    structure: &Structure,
    id: Uuid,
    format: crate::services::documents::DocumentFormat,
    content: &[u8],
) {
    if !format.is_rich_text() {
        return;
    }
    let Ok(crate::services::pwrite::Parsed::Current(file)) =
        crate::services::pwrite::parse(content)
    else {
        return;
    };
    if file.tags.is_empty() {
        return;
    }
    if let Err(error) = structure.tag_by_names(id, &file.tags).await {
        log::warn!("tags of imported document {id} not taken over: {error}");
    }
}

async fn update_from(
    structure: &Structure,
    outcome: Outcome,
) -> Result<StructureUpdate, CommandError> {
    let mut documents = Vec::new();
    let mut media = Vec::new();
    for element in &outcome.elements {
        let current = structure.element(element).await.map_err(structure_error)?;
        match element.kind {
            ElementKind::Document => documents.push(current),
            ElementKind::Media => media.push(current),
        }
    }
    Ok(StructureUpdate {
        subnets: structure
            .subnets()
            .await
            .map_err(structure_error)?
            .into_iter()
            .map(SubnetSummary::from)
            .collect(),
        tags: structure
            .tags()
            .await
            .map_err(structure_error)?
            .into_iter()
            .map(TagSummary::from)
            .collect(),
        documents,
        media,
        history: structure.history(),
        step: outcome.step,
        subject_id: outcome.subject_id,
    })
}

/// Everything the Explorer needs at the start.
#[tauri::command]
pub async fn structure_state(
    state: State<'_, AppState>,
    request: Input<EmptyRequest>,
) -> Result<StructureState, CommandError> {
    let _ = request.into_inner();
    state
        .session
        .read_structure(|structure, _| async move {
            let (documents, media) = structure.all_elements().await.map_err(structure_error)?;
            let subnets: Vec<SubnetSummary> = structure
                .subnets()
                .await
                .map_err(structure_error)?
                .into_iter()
                .map(SubnetSummary::from)
                .collect();
            let tags: Vec<TagSummary> = structure
                .tags()
                .await
                .map_err(structure_error)?
                .into_iter()
                .map(TagSummary::from)
                .collect();
            Ok(StructureState {
                documents: ElementPlacements::new(documents, &subnets, &tags),
                media: ElementPlacements::new(media, &subnets, &tags),
                subnets,
                tags,
                history: structure.history(),
            })
        })
        .await
}

/// Request naming one element.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct StructureDocumentRequest {
    pub id: String,
    #[serde(default)]
    #[ts(optional)]
    pub kind: Option<ElementKind>,
}

impl Validate for StructureDocumentRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_uuid("id", &self.id, "element").map(|_| ())
    }
}

/// Subnets and tags of one element (after copying or importing it).
#[tauri::command]
pub async fn structure_document(
    state: State<'_, AppState>,
    request: Input<StructureDocumentRequest>,
) -> Result<ElementStructure, CommandError> {
    let request = request.into_inner();
    let element = structure::Element {
        kind: request.kind.unwrap_or_default(),
        id: request.id,
    };
    state
        .session
        .with_structure(|structure, _| async move {
            structure.element(&element).await.map_err(structure_error)
        })
        .await
}

// --- Subnets ---------------------------------------------------------------------

/// Request of `subnet_create`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct CreateSubnetRequest {
    pub name: String,
    #[serde(default)]
    #[ts(optional)]
    pub parent_id: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub color: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub description: Option<String>,
}

impl Validate for CreateSubnetRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_optional("parentId", self.parent_id.as_ref(), "subnet")?;
        check(structure::validate_subnet_name(&self.name))?;
        if let Some(color) = &self.color {
            check(structure::validate_color(color))?;
        }
        if let Some(description) = &self.description {
            check(structure::validate_description(description))?;
        }
        Ok(())
    }
}

#[tauri::command]
pub async fn subnet_create(
    state: State<'_, AppState>,
    request: Input<CreateSubnetRequest>,
) -> Result<StructureUpdate, CommandError> {
    let request = request.into_inner();
    let parent = parse_optional("parentId", request.parent_id.as_ref(), "subnet")?;
    state
        .session
        .with_structure(|structure, _| async move {
            let outcome = structure
                .create_subnet(
                    &request.name,
                    parent,
                    request.color.as_deref(),
                    request.description.as_deref().unwrap_or(""),
                )
                .await
                .map_err(structure_error)?;
            update_from(&structure, outcome).await
        })
        .await
}

/// Request of `subnet_update`: the fields given change.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct UpdateSubnetRequest {
    pub id: String,
    #[serde(default)]
    #[ts(optional)]
    pub name: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub description: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub color: Option<String>,
}

impl Validate for UpdateSubnetRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_uuid("id", &self.id, "subnet")?;
        if let Some(name) = &self.name {
            check(structure::validate_subnet_name(name))?;
        }
        if let Some(description) = &self.description {
            check(structure::validate_description(description))?;
        }
        if let Some(color) = &self.color {
            check(structure::validate_color(color))?;
        }
        Ok(())
    }
}

#[tauri::command]
pub async fn subnet_update(
    state: State<'_, AppState>,
    request: Input<UpdateSubnetRequest>,
) -> Result<StructureUpdate, CommandError> {
    let request = request.into_inner();
    let id = parse_uuid("id", &request.id, "subnet")?;
    state
        .session
        .with_structure(|structure, _| async move {
            let outcome = structure
                .update_subnet(
                    id,
                    request.name.as_deref(),
                    request.description.as_deref(),
                    request.color.as_deref(),
                )
                .await
                .map_err(structure_error)?;
            update_from(&structure, outcome).await
        })
        .await
}

/// Request of `subnet_move`: no parent means the top level.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct MoveSubnetRequest {
    pub id: String,
    pub parent_id: Option<String>,
}

impl Validate for MoveSubnetRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_uuid("id", &self.id, "subnet")?;
        parse_optional("parentId", self.parent_id.as_ref(), "subnet")?;
        Ok(())
    }
}

#[tauri::command]
pub async fn subnet_move(
    state: State<'_, AppState>,
    request: Input<MoveSubnetRequest>,
) -> Result<StructureUpdate, CommandError> {
    let request = request.into_inner();
    let id = parse_uuid("id", &request.id, "subnet")?;
    let parent = parse_optional("parentId", request.parent_id.as_ref(), "subnet")?;
    state
        .session
        .with_structure(|structure, _| async move {
            let outcome = structure
                .move_subnet(id, parent)
                .await
                .map_err(structure_error)?;
            update_from(&structure, outcome).await
        })
        .await
}

/// Request of `subnet_delete`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct DeleteSubnetRequest {
    pub id: String,
    /// Delete its subnets too (otherwise they move one level up).
    pub with_children: bool,
}

impl Validate for DeleteSubnetRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_uuid("id", &self.id, "subnet").map(|_| ())
    }
}

/// Deletes a subnet; elements are never deleted (section 16).
#[tauri::command]
pub async fn subnet_delete(
    state: State<'_, AppState>,
    request: Input<DeleteSubnetRequest>,
) -> Result<StructureUpdate, CommandError> {
    let request = request.into_inner();
    let id = parse_uuid("id", &request.id, "subnet")?;
    state
        .session
        .with_structure(|structure, _| async move {
            let outcome = structure
                .delete_subnet(id, request.with_children)
                .await
                .map_err(structure_error)?;
            log::info!("subnet {id} deleted");
            update_from(&structure, outcome).await
        })
        .await
}

// --- Memberships -----------------------------------------------------------------

/// A document and a subnet.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct MembershipRequest {
    pub id: String,
    #[serde(default)]
    #[ts(optional)]
    pub kind: Option<ElementKind>,
    pub subnet_id: String,
}

impl Validate for MembershipRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_uuid("id", &self.id, "element")?;
        parse_uuid("subnetId", &self.subnet_id, "subnet")?;
        Ok(())
    }
}

/// Request of `document_move`: no subnet means "Nicht zugeordnet".
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct MoveDocumentRequest {
    pub id: String,
    #[serde(default)]
    #[ts(optional)]
    pub kind: Option<ElementKind>,
    pub subnet_id: Option<String>,
}

impl Validate for MoveDocumentRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_uuid("id", &self.id, "element")?;
        parse_optional("subnetId", self.subnet_id.as_ref(), "subnet")?;
        Ok(())
    }
}

#[derive(Clone, Copy)]
enum MembershipChange {
    Assign,
    Unassign,
    Primary,
}

async fn change_membership(
    state: &AppState,
    request: MembershipRequest,
    change: MembershipChange,
) -> Result<StructureUpdate, CommandError> {
    let id = parse_uuid("id", &request.id, "element")?;
    let kind = request.kind.unwrap_or_default();
    let subnet = parse_uuid("subnetId", &request.subnet_id, "subnet")?;
    state
        .session
        .with_structure(|structure, _| async move {
            let outcome = match change {
                MembershipChange::Assign => structure.assign_element(kind, id, subnet).await,
                MembershipChange::Unassign => structure.unassign_element(kind, id, subnet).await,
                MembershipChange::Primary => structure.set_primary_element(kind, id, subnet).await,
            }
            .map_err(structure_error)?;
            update_from(&structure, outcome).await
        })
        .await
}

/// "Zuordnen zu …": adds a subnet; the first one is primary.
#[tauri::command]
pub async fn document_assign(
    state: State<'_, AppState>,
    request: Input<MembershipRequest>,
) -> Result<StructureUpdate, CommandError> {
    change_membership(&state, request.into_inner(), MembershipChange::Assign).await
}

/// "Aus „X“ entfernen".
#[tauri::command]
pub async fn document_unassign(
    state: State<'_, AppState>,
    request: Input<MembershipRequest>,
) -> Result<StructureUpdate, CommandError> {
    change_membership(&state, request.into_inner(), MembershipChange::Unassign).await
}

/// "Als primär festlegen".
#[tauri::command]
pub async fn document_set_primary(
    state: State<'_, AppState>,
    request: Input<MembershipRequest>,
) -> Result<StructureUpdate, CommandError> {
    change_membership(&state, request.into_inner(), MembershipChange::Primary).await
}

/// "Verschieben nach …": changes the primary subnet (section 13).
#[tauri::command]
pub async fn document_move(
    state: State<'_, AppState>,
    request: Input<MoveDocumentRequest>,
) -> Result<StructureUpdate, CommandError> {
    let request = request.into_inner();
    let id = parse_uuid("id", &request.id, "element")?;
    let kind = request.kind.unwrap_or_default();
    let subnet = parse_optional("subnetId", request.subnet_id.as_ref(), "subnet")?;
    state
        .session
        .with_structure(|structure, _| async move {
            let outcome = structure
                .move_element(kind, id, subnet)
                .await
                .map_err(structure_error)?;
            update_from(&structure, outcome).await
        })
        .await
}

// --- Tags ------------------------------------------------------------------------

/// A tag name.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct TagNameRequest {
    pub name: String,
}

impl Validate for TagNameRequest {
    fn validate(&self) -> Result<(), CommandError> {
        check(structure::validate_tag_name(&self.name))
    }
}

/// One tag.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct TagRequest {
    pub id: String,
}

impl Validate for TagRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_uuid("id", &self.id, "tag").map(|_| ())
    }
}

/// Request of `tag_rename`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct RenameTagRequest {
    pub id: String,
    pub name: String,
}

impl Validate for RenameTagRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_uuid("id", &self.id, "tag")?;
        check(structure::validate_tag_name(&self.name))
    }
}

/// Request of `tag_merge`: `source` goes into `target`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct MergeTagsRequest {
    pub source_id: String,
    pub target_id: String,
}

impl Validate for MergeTagsRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_uuid("sourceId", &self.source_id, "tag")?;
        parse_uuid("targetId", &self.target_id, "tag")?;
        if self.source_id == self.target_id {
            return Err(CommandError::invalid_input("targetId", "same tag"));
        }
        Ok(())
    }
}

/// Request of `document_tag`: a tag by name (created if new).
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct DocumentTagRequest {
    pub id: String,
    #[serde(default)]
    #[ts(optional)]
    pub kind: Option<ElementKind>,
    pub name: String,
}

impl Validate for DocumentTagRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_uuid("id", &self.id, "element")?;
        check(structure::validate_tag_name(&self.name))
    }
}

/// Request of `document_untag`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct DocumentUntagRequest {
    pub id: String,
    #[serde(default)]
    #[ts(optional)]
    pub kind: Option<ElementKind>,
    pub tag_id: String,
}

impl Validate for DocumentUntagRequest {
    fn validate(&self) -> Result<(), CommandError> {
        parse_uuid("id", &self.id, "element")?;
        parse_uuid("tagId", &self.tag_id, "tag")?;
        Ok(())
    }
}

#[tauri::command]
pub async fn tag_create(
    state: State<'_, AppState>,
    request: Input<TagNameRequest>,
) -> Result<StructureUpdate, CommandError> {
    let name = request.into_inner().name;
    state
        .session
        .with_structure(|structure, _| async move {
            let outcome = structure.create_tag(&name).await.map_err(structure_error)?;
            update_from(&structure, outcome).await
        })
        .await
}

/// Renames a tag; a name another tag has fails with `TAG_NAME_TAKEN` and
/// that tag's id, so the interface can offer to merge.
#[tauri::command]
pub async fn tag_rename(
    state: State<'_, AppState>,
    request: Input<RenameTagRequest>,
) -> Result<StructureUpdate, CommandError> {
    let request = request.into_inner();
    let id = parse_uuid("id", &request.id, "tag")?;
    state
        .session
        .with_structure(|structure, _| async move {
            let outcome = structure
                .rename_tag(id, &request.name)
                .await
                .map_err(structure_error)?;
            update_from(&structure, outcome).await
        })
        .await
}

#[tauri::command]
pub async fn tag_merge(
    state: State<'_, AppState>,
    request: Input<MergeTagsRequest>,
) -> Result<StructureUpdate, CommandError> {
    let request = request.into_inner();
    let source = parse_uuid("sourceId", &request.source_id, "tag")?;
    let target = parse_uuid("targetId", &request.target_id, "tag")?;
    state
        .session
        .with_structure(|structure, _| async move {
            let outcome = structure
                .merge_tags(source, target)
                .await
                .map_err(structure_error)?;
            update_from(&structure, outcome).await
        })
        .await
}

/// Deletes a tag; documents only lose it.
#[tauri::command]
pub async fn tag_delete(
    state: State<'_, AppState>,
    request: Input<TagRequest>,
) -> Result<StructureUpdate, CommandError> {
    let id = parse_uuid("id", &request.into_inner().id, "tag")?;
    state
        .session
        .with_structure(|structure, _| async move {
            let outcome = structure.delete_tag(id).await.map_err(structure_error)?;
            update_from(&structure, outcome).await
        })
        .await
}

#[tauri::command]
pub async fn document_tag(
    state: State<'_, AppState>,
    request: Input<DocumentTagRequest>,
) -> Result<StructureUpdate, CommandError> {
    let request = request.into_inner();
    let id = parse_uuid("id", &request.id, "element")?;
    let kind = request.kind.unwrap_or_default();
    state
        .session
        .with_structure(|structure, _| async move {
            let outcome = structure
                .tag_element(kind, id, &request.name)
                .await
                .map_err(structure_error)?;
            update_from(&structure, outcome).await
        })
        .await
}

#[tauri::command]
pub async fn document_untag(
    state: State<'_, AppState>,
    request: Input<DocumentUntagRequest>,
) -> Result<StructureUpdate, CommandError> {
    let request = request.into_inner();
    let id = parse_uuid("id", &request.id, "element")?;
    let kind = request.kind.unwrap_or_default();
    let tag = parse_uuid("tagId", &request.tag_id, "tag")?;
    state
        .session
        .with_structure(|structure, _| async move {
            let outcome = structure
                .untag_element(kind, id, tag)
                .await
                .map_err(structure_error)?;
            update_from(&structure, outcome).await
        })
        .await
}

// --- Undo ------------------------------------------------------------------------

async fn replay(state: &AppState, undo: bool) -> Result<Option<StructureUpdate>, CommandError> {
    state
        .session
        .with_structure(|structure, _| async move {
            let outcome = if undo {
                structure.undo().await
            } else {
                structure.redo().await
            };
            match outcome {
                Ok(Some(outcome)) => update_from(&structure, outcome).await.map(Some),
                Ok(None) => Ok(None),
                Err(error) => Err(structure_error(error)),
            }
        })
        .await
}

/// The next steps to undo and redo (after an action of another module,
/// such as moving a document to the trash).
#[tauri::command]
pub async fn structure_history(
    state: State<'_, AppState>,
    request: Input<EmptyRequest>,
) -> Result<UndoHistory, CommandError> {
    let _ = request.into_inner();
    state
        .session
        .with_structure(|structure, _| async move { Ok(structure.history()) })
        .await
}

/// Undoes the last structural step (`null` if there is none).
#[tauri::command]
pub async fn structure_undo(
    state: State<'_, AppState>,
    request: Input<EmptyRequest>,
) -> Result<Option<StructureUpdate>, CommandError> {
    let _ = request.into_inner();
    replay(&state, true).await
}

/// Redoes the last undone structural step (`null` if there is none).
#[tauri::command]
pub async fn structure_redo(
    state: State<'_, AppState>,
    request: Input<EmptyRequest>,
) -> Result<Option<StructureUpdate>, CommandError> {
    let _ = request.into_inner();
    replay(&state, false).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn subnet(id: &str) -> SubnetSummary {
        SubnetSummary {
            id: id.to_owned(),
            name: id.to_owned(),
            description: String::new(),
            color: "blue".to_owned(),
            parent_id: None,
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    fn tag(id: &str) -> TagSummary {
        TagSummary {
            id: id.to_owned(),
            name: id.to_owned(),
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    fn element(id: &str, subnets: &[&str], tags: &[&str]) -> ElementStructure {
        ElementStructure {
            id: id.to_owned(),
            subnet_ids: subnets.iter().map(|s| (*s).to_owned()).collect(),
            tag_ids: tags.iter().map(|t| (*t).to_owned()).collect(),
        }
    }

    #[test]
    fn placements_name_subnets_and_tags_by_position_in_their_order() {
        let subnets = [subnet("s0"), subnet("s1"), subnet("s2")];
        let tags = [tag("t0"), tag("t1")];
        let placements = ElementPlacements::new(
            vec![
                // The primary subnet first, even if it is not the first in the list.
                element("a", &["s2", "s0"], &["t1", "t0"]),
                element("b", &[], &["t0"]),
                // An id missing from the lists is left out.
                element("c", &["gone", "s1"], &["gone"]),
            ],
            &subnets,
            &tags,
        );
        assert_eq!(placements.ids, ["a", "b", "c"]);
        assert_eq!(placements.subnets, [vec![2, 0], vec![], vec![1]]);
        assert_eq!(placements.tags, [vec![1, 0], vec![0], vec![]]);
        assert_eq!(
            ElementPlacements::new(Vec::new(), &subnets, &tags),
            ElementPlacements::default()
        );
    }
}

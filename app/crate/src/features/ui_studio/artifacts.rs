// User-owned Studio artifacts. Revisions are immutable and writes declare their base.
use serde_json::{json, Value};
use sqlx::SqlitePool;

use crate::core::{now_ms, paths};
use crate::tools::ToolCtx;

#[derive(sqlx::FromRow)]
struct Artifact {
    id: String,
    title: String,
    current_revision: i64,
}

#[derive(Default, sqlx::FromRow)]
struct Source {
    js: Option<String>,
    css: Option<String>,
    html: Option<String>,
    data: Option<String>,
}

pub async fn execute(ctx: ToolCtx, args: Value) -> Result<Value, String> {
    let action = args["action"].as_str().unwrap_or("list");
    let kind = match args["kind"].as_str().unwrap_or("component") {
        "view" => "component",
        "whiteboard" | "pizarron" => "whiteboard",
        "component" => "component",
        "page" => "page",
        _ => return Err("studio.invalid_kind".into()),
    };
    if matches!(action, "list" | "status") {
        let rows: Vec<(String,String,String,i64,i64)> = sqlx::query_as(
            "SELECT kind,slug,title,current_revision,updated_at FROM studio_artifacts WHERE user_id=?
             AND archived_at IS NULL ORDER BY updated_at DESC LIMIT 100")
            .bind(ctx.user_id).fetch_all(&ctx.db).await.map_err(db_error)?;
        let artifacts: Vec<_> = rows.into_iter().map(|(kind,slug,title,revision,updated)| {
            json!({"kind":kind,"slug":slug,"title":title,"revision":revision,"updated_at":updated})
        }).collect();
        return Ok(json!({"artifacts":artifacts}));
    }
    let slug = args["slug"].as_str().filter(|name| valid_slug(name)).ok_or("studio.invalid_slug")?;
    let artifact: Option<Artifact> = sqlx::query_as("SELECT id,title,current_revision FROM studio_artifacts
        WHERE user_id=? AND kind=? AND slug=? AND archived_at IS NULL")
        .bind(ctx.user_id).bind(kind).bind(slug).fetch_optional(&ctx.db).await.map_err(db_error)?;
    if matches!(action,"write"|"edit"|"validate") {
        let revision = artifact.as_ref().map_or(0, |item| item.current_revision);
        let mut source = match &artifact {
            Some(item) => read_source(&ctx.db, &item.id, revision).await?,
            None => Source::default(),
        };
        if action=="edit" {
            edit(&mut source, &args)?;
        } else {
            source.patch(&args);
        }
        source.validate(kind)?;
        if action=="validate" { return Ok(json!({"valid":true,"kind":kind,"slug":slug})); }
        let expected = args["base_revision"].as_i64().unwrap_or(0);
        if expected != revision { return Err("studio.revision_conflict".into()); }
        let now=now_ms();
        let mut trans=ctx.db.begin().await.map_err(db_error)?;
        let id = if let Some(item)=artifact { item.id } else {
            let id=uuid::Uuid::new_v4().to_string();
            sqlx::query("INSERT INTO studio_artifacts (id,user_id,kind,slug,title,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
                .bind(&id).bind(ctx.user_id).bind(kind).bind(slug).bind(args["title"].as_str().unwrap_or(slug))
                .bind(now).bind(now).execute(&mut *trans).await.map_err(db_error)?;
            id
        };
        sqlx::query("INSERT INTO studio_revisions (artifact_id,revision,js,css,html,data,message,session_id,created_at)
            VALUES (?,?,?,?,?,?,?,?,?)")
            .bind(&id).bind(revision+1).bind(&source.js).bind(&source.css).bind(&source.html).bind(&source.data)
            .bind(args["message"].as_str().unwrap_or_default()).bind(&ctx.session_id).bind(now)
            .execute(&mut *trans).await.map_err(db_error)?;
        trans.commit().await.map_err(db_error)?;
        ctx.hub.publish(ctx.user_id,json!({"type":"studio_artifacts_changed"}));
        return Ok(json!({"id":id,"slug":slug,"kind":kind,"revision":revision+1}));
    }
    let artifact=artifact.ok_or("studio.not_found")?;
    match action {
        "history" => {
            let rows: Vec<(i64,String,i64)> = sqlx::query_as("SELECT revision,message,created_at FROM studio_revisions
                WHERE artifact_id=? ORDER BY revision DESC LIMIT 100").bind(&artifact.id)
                .fetch_all(&ctx.db).await.map_err(db_error)?;
            let history: Vec<_> = rows.into_iter().map(|(revision,message,created_at)| json!({
                "revision":revision,"message":message,"created_at":created_at,
            })).collect();
            Ok(json!({"history":history,"current_revision":artifact.current_revision}))
        }
        "delete" => {
            let current=args["base_revision"].as_i64().ok_or("studio.base_revision_required")?;
            let archived=sqlx::query("UPDATE studio_artifacts SET archived_at=? WHERE id=? AND user_id=? AND current_revision=?")
                .bind(now_ms()).bind(&artifact.id).bind(ctx.user_id).bind(current).execute(&ctx.db).await.map_err(db_error)?;
            if archived.rows_affected()!=1 { return Err("studio.revision_conflict".into()); }
            ctx.hub.publish(ctx.user_id,json!({"type":"studio_artifacts_changed"}));
            Ok(json!({"archived":true}))
        }
        "read" | "promote" => {
            let revision=args["revision"].as_i64().unwrap_or(artifact.current_revision);
            let source=read_source(&ctx.db,&artifact.id,revision).await?;
            if action=="promote" { return export(&ctx,kind,slug,revision,source).await; }
            let offset=args["offset"].as_u64().unwrap_or(0) as usize;
            let limit=args["limit"].as_u64().unwrap_or(5000) as usize;
            let fields = source.json();
            let window = |key: &str| fields[key].as_str().map(|text| text.chars().skip(offset).take(limit).collect::<String>());
            let next_offset = ["js", "css", "html", "data"].iter().any(|key| {
                fields[*key].as_str().is_some_and(|text| text.chars().count() > offset + limit)
            }).then_some(offset + limit);
            Ok(json!({"id":artifact.id,"title":artifact.title,"kind":kind,"slug":slug,"revision":revision,
                "js":window("js"),"css":window("css"),"html":window("html"),"data":window("data"),
                "next_offset":next_offset}))
        }
        _ => Err("studio.unknown_action".into()),
    }
}

impl Source {
    fn patch(&mut self, args: &Value) {
        for (key,target) in [("js",&mut self.js),("css",&mut self.css),("html",&mut self.html)] {
            if let Some(text)=args[key].as_str() { *target=Some(text.to_owned()); }
        }
        if args["data"].is_object() || args["data"].is_array() { self.data=Some(args["data"].to_string()); }
    }

    fn validate(&self, kind: &str) -> Result<(),String> {
        let valid=match kind {
            "component" => (self.js.is_some() || self.css.is_some()) && self.html.is_none() && self.data.is_none(),
            "page" => self.html.is_some() && self.js.is_none() && self.css.is_none() && self.data.is_none(),
            "whiteboard" => self.data.is_some() && self.js.is_none() && self.css.is_none() && self.html.is_none(),
            _ => false,
        };
        if !valid || [&self.js,&self.css,&self.html,&self.data].into_iter().flatten().any(|text| text.len()>200_000) {
            return Err("studio.invalid_source".into());
        }
        Ok(())
    }

    fn json(&self)->Value { json!({"js":self.js,"css":self.css,"html":self.html,"data":self.data}) }
}

fn edit(source: &mut Source,args: &Value)->Result<(),String>{
    let field=match args["field"].as_str() {
        Some("js")=>&mut source.js, Some("css")=>&mut source.css, Some("html")=>&mut source.html,
        _=>return Err("studio.invalid_field".into()),
    };
    let text=field.as_deref().ok_or("studio.invalid_field")?;
    let before=args["old_text"].as_str().filter(|text| !text.is_empty()).ok_or("studio.invalid_edit")?;
    let after=args["new_text"].as_str().ok_or("studio.invalid_edit")?;
    let count=text.matches(before).count();
    if count==0 || count>1 && args["replace_all"]!=true {return Err("studio.edit_not_unique".into());}
    *field=Some(text.replace(before,after));
    Ok(())
}

async fn read_source(db:&SqlitePool,id:&str,revision:i64)->Result<Source,String>{
    sqlx::query_as("SELECT js,css,html,data FROM studio_revisions WHERE artifact_id=? AND revision=?")
        .bind(id).bind(revision).fetch_optional(db).await.map_err(db_error)?.ok_or_else(|| "studio.not_found".into())
}

async fn export(ctx:&ToolCtx,kind:&str,slug:&str,revision:i64,source:Source)->Result<Value,String>{
    let workspace=paths::user_workspace(&ctx.db,&paths::data_dir(),ctx.user_id).await
        .map_err(|error|error.to_string())?.ok_or("auth.user_not_found")?;
    let root=tokio::fs::canonicalize(workspace).await.map_err(|error|error.to_string())?;
    let destination=root.join(format!("{slug}-r{revision}-{}.studio.json",uuid::Uuid::new_v4().simple()));
    let bundle=json!({"kind":kind,"slug":slug,"revision":revision,"source":source.json()});
    use tokio::io::AsyncWriteExt;
    let mut file=tokio::fs::OpenOptions::new().write(true).create_new(true).open(&destination).await
        .map_err(|error|error.to_string())?;
    file.write_all(bundle.to_string().as_bytes()).await.map_err(|error|error.to_string())?;
    Ok(json!({"path":destination,"revision":revision}))
}

fn valid_slug(name:&str)->bool {
    !name.is_empty() && name.len()<=72 && name.as_bytes()[0].is_ascii_alphanumeric()
        && name.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte==b'-')
}

fn db_error(error:sqlx::Error)->String {
    if error.to_string().contains("studio.revision_conflict") { "studio.revision_conflict".into() }
    else { error.to_string() }
}

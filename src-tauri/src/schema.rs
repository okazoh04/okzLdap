//! サーバーのスキーマ（subschema）を読み、エントリに追加できる属性を求める。
//! objectClass の SUP 連鎖をたどって MUST / MAY を集める（RFC 4512）。
use crate::errors::err;
use crate::ldap_ops::run;
use ldap3::{Ldap, Scope, SearchEntry};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};

/// 追加候補 1 件
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttrCandidate {
    pub name: String,
    /// MUST（必須）かどうか
    pub required: bool,
    /// SINGLE-VALUE（値は 1 つだけ）かどうか
    pub single: bool,
}

#[derive(Debug, Clone, Default)]
struct ObjClass {
    sup: Vec<String>,
    must: Vec<String>,
    may: Vec<String>,
}

#[derive(Debug, Clone, Default)]
struct AttrType {
    name: String,
    single: bool,
    no_user_mod: bool,
}

/// 解析済みスキーマ。キーは小文字化した名前（別名もすべて登録する）
pub struct Schema {
    classes: HashMap<String, ObjClass>,
    attrs: HashMap<String, AttrType>,
}

/// 字句。引用符付きの値はキーワードと見なさない
struct Tok {
    text: String,
    quoted: bool,
}

/// 区切り（括弧・$・空白）と '...' の引用を字句に分ける
fn tokenize(s: &str) -> Vec<Tok> {
    let chars: Vec<char> = s.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c.is_whitespace() {
            i += 1;
        } else if matches!(c, '(' | ')' | '$') {
            out.push(Tok { text: c.to_string(), quoted: false });
            i += 1;
        } else if c == '\'' {
            let start = i + 1;
            i += 1;
            while i < chars.len() && chars[i] != '\'' {
                i += 1;
            }
            out.push(Tok { text: chars[start..i].iter().collect(), quoted: true });
            i += 1;
        } else {
            let start = i;
            while i < chars.len() && !chars[i].is_whitespace() && !matches!(chars[i], '(' | ')' | '$' | '\'') {
                i += 1;
            }
            out.push(Tok { text: chars[start..i].iter().collect(), quoted: false });
        }
    }
    out
}

/// `( OID キーワード 値... )` を キーワード（大文字）→ 値の列 にする。値の無いフラグは空の列になる
fn parse_def(s: &str) -> HashMap<String, Vec<String>> {
    const KEYWORDS: &[&str] = &[
        "NAME", "DESC", "OBSOLETE", "SUP", "ABSTRACT", "STRUCTURAL", "AUXILIARY", "MUST", "MAY",
        "EQUALITY", "ORDERING", "SUBSTR", "SYNTAX", "SINGLE-VALUE", "COLLECTIVE",
        "NO-USER-MODIFICATION", "USAGE",
    ];
    let mut map: HashMap<String, Vec<String>> = HashMap::new();
    let toks = tokenize(s);
    let mut current: Option<String> = None;
    for (idx, t) in toks.iter().enumerate() {
        // 先頭の "(" と OID は読み飛ばす
        if idx < 2 {
            continue;
        }
        if t.text == "(" || t.text == ")" || t.text == "$" {
            continue;
        }
        let upper = t.text.to_ascii_uppercase();
        if !t.quoted && KEYWORDS.contains(&upper.as_str()) {
            map.entry(upper.clone()).or_default();
            current = Some(upper);
        } else if let Some(key) = &current {
            map.entry(key.clone()).or_default().push(t.text.clone());
        }
    }
    map
}

fn first_name(map: &HashMap<String, Vec<String>>) -> Option<String> {
    map.get("NAME").and_then(|v| v.first()).cloned()
}

fn all_names(map: &HashMap<String, Vec<String>>) -> Vec<String> {
    map.get("NAME").cloned().unwrap_or_default()
}

fn values(map: &HashMap<String, Vec<String>>, key: &str) -> Vec<String> {
    map.get(key).cloned().unwrap_or_default()
}

/// 属性値を大文字小文字を区別せずに取り出す（サーバーによって属性名の表記が違うため）
fn attr_values(e: &SearchEntry, name: &str) -> Vec<String> {
    e.attrs
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.clone())
        .unwrap_or_default()
}

impl Schema {
    /// サーバーのスキーマを読み込む。subschemaSubentry を返さないサーバーはエラーにする
    pub async fn load(ldap: &mut Ldap) -> Result<Schema, String> {
        let (root, _) = run(async {
            ldap.search("", Scope::Base, "(objectClass=*)", vec!["subschemaSubentry"]).await?.success()
        })
        .await?;
        let subschema = root
            .into_iter()
            .map(SearchEntry::construct)
            .find_map(|e| attr_values(&e, "subschemaSubentry").into_iter().next())
            .ok_or_else(|| err("errSchemaMissing", &[]))?;

        let (entries, _) = run(async {
            ldap.search(&subschema, Scope::Base, "(objectClass=*)", vec!["objectClasses", "attributeTypes"])
                .await?
                .success()
        })
        .await?;
        let entry = entries
            .into_iter()
            .map(SearchEntry::construct)
            .next()
            .ok_or_else(|| err("errSchemaEntryMissing", &[]))?;

        let mut classes = HashMap::new();
        for def in attr_values(&entry, "objectClasses") {
            let map = parse_def(&def);
            let oc = ObjClass {
                sup: values(&map, "SUP").iter().map(|s| s.to_lowercase()).collect(),
                must: values(&map, "MUST"),
                may: values(&map, "MAY"),
            };
            for name in all_names(&map) {
                classes.insert(name.to_lowercase(), oc.clone());
            }
        }

        let mut attrs = HashMap::new();
        for def in attr_values(&entry, "attributeTypes") {
            let map = parse_def(&def);
            let Some(name) = first_name(&map) else { continue };
            let at = AttrType {
                name: name.clone(),
                single: map.contains_key("SINGLE-VALUE"),
                no_user_mod: map.contains_key("NO-USER-MODIFICATION"),
            };
            for alias in all_names(&map) {
                attrs.insert(alias.to_lowercase(), at.clone());
            }
        }

        Ok(Schema { classes, attrs })
    }

    /// スキーマに定義された属性名（重複なし・名前順）。検索条件の入力補完に使う
    pub fn attribute_names(&self) -> Vec<String> {
        let mut names: Vec<String> = self.attrs.values().map(|a| a.name.clone()).collect();
        names.sort_by_key(|n| n.to_lowercase());
        names.dedup();
        names
    }

    /// 指定の objectClass（SUP を含む）で許される属性の候補。必須を先頭にし、名前順に並べる。
    /// 利用者が編集できない属性（NO-USER-MODIFICATION）と objectClass 自体は含めない
    pub fn candidates(&self, object_classes: &[String]) -> Vec<AttrCandidate> {
        let mut must: BTreeMap<String, String> = BTreeMap::new();
        let mut may: BTreeMap<String, String> = BTreeMap::new();
        let mut seen: HashSet<String> = HashSet::new();
        let mut stack: Vec<String> = object_classes.iter().map(|s| s.to_lowercase()).collect();

        while let Some(oc) = stack.pop() {
            if !seen.insert(oc.clone()) {
                continue;
            }
            let Some(def) = self.classes.get(&oc) else { continue };
            for m in &def.must {
                must.entry(m.to_lowercase()).or_insert_with(|| m.clone());
            }
            for m in &def.may {
                may.entry(m.to_lowercase()).or_insert_with(|| m.clone());
            }
            stack.extend(def.sup.iter().cloned());
        }

        let mut out: Vec<AttrCandidate> = Vec::new();
        for (key, raw) in must.iter().chain(may.iter()) {
            if key == "objectclass" || out.iter().any(|c| c.name.eq_ignore_ascii_case(raw)) {
                continue;
            }
            let at = self.attrs.get(key);
            if at.is_some_and(|a| a.no_user_mod) {
                continue;
            }
            out.push(AttrCandidate {
                name: at.map(|a| a.name.clone()).unwrap_or_else(|| raw.clone()),
                required: must.contains_key(key),
                single: at.is_some_and(|a| a.single),
            });
        }
        out.sort_by(|a, b| b.required.cmp(&a.required).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_definition_with_lists_and_flags() {
        let def = "( 2.5.6.7 NAME ( 'posixAccount' 'x' ) DESC 'a MUST b' SUP top AUXILIARY MUST ( uid $ cn ) MAY ( gecos $ 'description' ) )";
        let map = parse_def(def);
        assert_eq!(first_name(&map).as_deref(), Some("posixAccount"));
        assert_eq!(all_names(&map), vec!["posixAccount", "x"]);
        assert_eq!(values(&map, "SUP"), vec!["top"]);
        assert_eq!(values(&map, "MUST"), vec!["uid", "cn"]);
        assert_eq!(values(&map, "MAY"), vec!["gecos", "description"]);
        assert!(map.contains_key("AUXILIARY"));
    }

    #[test]
    fn candidates_follow_sup_chain_and_required_first() {
        let mut classes = HashMap::new();
        classes.insert("top".to_string(), ObjClass { sup: vec![], must: vec!["objectClass".into()], may: vec![] });
        classes.insert(
            "person".to_string(),
            ObjClass { sup: vec!["top".into()], must: vec!["cn".into(), "sn".into()], may: vec!["description".into()] },
        );
        classes.insert(
            "inetorgperson".to_string(),
            ObjClass { sup: vec!["person".into()], must: vec![], may: vec!["mail".into(), "uid".into()] },
        );
        let mut attrs = HashMap::new();
        attrs.insert("cn".to_string(), AttrType { name: "cn".into(), single: false, no_user_mod: false });
        attrs.insert("createtimestamp".to_string(), AttrType { name: "createTimestamp".into(), single: true, no_user_mod: true });
        let schema = Schema { classes, attrs };

        let got = schema.candidates(&["inetOrgPerson".to_string()]);
        let names: Vec<&str> = got.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, vec!["cn", "sn", "description", "mail", "uid"]);
        assert!(got[0].required && got[1].required && !got[2].required);
        assert!(!names.iter().any(|n| n.eq_ignore_ascii_case("objectClass")));
    }
}

//! LDIF（RFC 2849）の書き出しと読み込み。LDAP 通信には依存しない純粋な変換処理。
//! 1 エントリ = 1 ブロック（空行区切り）。
use crate::ldap_ops::EntryData;
use base64::{engine::general_purpose::STANDARD as B64, Engine};

/// 1 行の最大長（RFC 2849 の折り返し基準）
const LINE_MAX: usize = 76;

/// 1 レコード分（DN と属性。同名属性の値はまとめる）
#[derive(Debug, Clone)]
pub struct Record {
    pub dn: String,
    pub attrs: Vec<(String, Vec<Vec<u8>>)>,
}

/// DN の階層の深さ。親を先に処理するための並べ替えに使う
pub fn dn_depth(dn: &str) -> usize {
    if dn.trim().is_empty() {
        return 0;
    }
    let mut depth = 1;
    let mut escaped = false;
    for c in dn.chars() {
        if std::mem::take(&mut escaped) {
            continue;
        }
        match c {
            '\\' => escaped = true,
            ',' => depth += 1,
            _ => {}
        }
    }
    depth
}

/// SAFE-STRING として素のまま書けるか（ASCII のみ・先頭が空白/:/< でない）
fn is_safe(s: &str) -> bool {
    let b = s.as_bytes();
    if let Some(b' ' | b':' | b'<') = b.first() {
        return false;
    }
    b.iter().all(|&c| c != 0 && c != b'\n' && c != b'\r' && c < 0x80)
}

/// 76 桁を超える行は、続き行を先頭スペース付きで折り返す。UTF-8 の文字境界は崩さない
fn fold(out: &mut String, line: &str) {
    let mut rest = line;
    let mut limit = LINE_MAX;
    while rest.len() > limit {
        let mut cut = limit;
        while !rest.is_char_boundary(cut) {
            cut -= 1;
        }
        out.push_str(&rest[..cut]);
        out.push('\n');
        out.push(' ');
        rest = &rest[cut..];
        limit = LINE_MAX - 1;
    }
    out.push_str(rest);
    out.push('\n');
}

/// 1 つの値を書く。`b64_given` は値が既に base64 のとき（バイナリ属性）
fn push_value(out: &mut String, name: &str, value: &str, b64_given: bool) {
    let line = if b64_given {
        format!("{name}:: {value}")
    } else if value.is_empty() {
        format!("{name}:")
    } else if is_safe(value) {
        format!("{name}: {value}")
    } else {
        format!("{name}:: {}", B64.encode(value.as_bytes()))
    };
    fold(out, &line);
}

/// エントリ列を LDIF テキストにする。親が先に来るよう DN の深さ順に並べる
pub fn encode(entries: &[EntryData]) -> String {
    let mut sorted: Vec<&EntryData> = entries.iter().collect();
    sorted.sort_by(|a, b| dn_depth(&a.dn).cmp(&dn_depth(&b.dn)).then_with(|| a.dn.cmp(&b.dn)));

    let mut out = String::from("version: 1\n\n");
    for e in sorted {
        push_value(&mut out, "dn", &e.dn, false);
        for a in &e.attributes {
            for v in &a.values {
                push_value(&mut out, &a.name, v, a.binary);
            }
        }
        out.push('\n');
    }
    out
}

/// テキストを空行区切りのブロックにする。折り返し行は戻し、コメント行は除く。
/// 戻り値は (ブロック先頭の行番号, 論理行の列)
fn blocks(text: &str) -> Vec<(usize, Vec<String>)> {
    let mut out: Vec<(usize, Vec<String>)> = Vec::new();
    let mut cur: Vec<String> = Vec::new();
    let mut cur_start = 1;
    for (i, raw) in text.lines().enumerate() {
        if raw.trim().is_empty() {
            if !cur.is_empty() {
                out.push((cur_start, std::mem::take(&mut cur)));
            }
            continue;
        }
        if let Some(rest) = raw.strip_prefix(' ') {
            if let Some(last) = cur.last_mut() {
                last.push_str(rest);
                continue;
            }
        }
        if raw.starts_with('#') {
            continue;
        }
        if cur.is_empty() {
            cur_start = i + 1;
        }
        cur.push(raw.to_string());
    }
    if !cur.is_empty() {
        out.push((cur_start, cur));
    }
    out
}

/// "name: value" / "name:: base64" を (名前, base64 か, 値の部分) に分ける
fn split_line(line: &str) -> Result<(&str, bool, &str), String> {
    let idx = line.find(':').ok_or_else(|| format!("':' がありません: {line}"))?;
    let name = &line[..idx];
    if name.is_empty() {
        return Err("属性名が空です".to_string());
    }
    let rest = &line[idx + 1..];
    if let Some(b64) = rest.strip_prefix(':') {
        Ok((name, true, b64.trim_start()))
    } else if rest.starts_with('<') {
        Err("URL 形式の値（name:<）は未対応です".to_string())
    } else {
        Ok((name, false, rest.strip_prefix(' ').unwrap_or(rest)))
    }
}

fn parse_block(lines: &[String]) -> Result<Record, String> {
    let mut dn: Option<String> = None;
    let mut attrs: Vec<(String, Vec<Vec<u8>>)> = Vec::new();
    for line in lines {
        let (name, b64, value) = split_line(line)?;
        let bytes = if b64 {
            B64.decode(value.trim()).map_err(|e| format!("base64 が不正です ({name}): {e}"))?
        } else {
            value.as_bytes().to_vec()
        };
        if name.eq_ignore_ascii_case("dn") {
            dn = Some(String::from_utf8(bytes).map_err(|_| "dn が UTF-8 ではありません".to_string())?);
        } else if name.eq_ignore_ascii_case("changetype") {
            if value.trim() != "add" {
                return Err(format!("changetype は add のみ対応しています: {}", value.trim()));
            }
        } else if let Some((_, vals)) = attrs.iter_mut().find(|(n, _)| n.eq_ignore_ascii_case(name)) {
            vals.push(bytes);
        } else {
            attrs.push((name.to_string(), vec![bytes]));
        }
    }
    let dn = dn.ok_or_else(|| "dn がありません".to_string())?;
    Ok(Record { dn, attrs })
}

/// LDIF テキストを解析する。レコードごとに結果を返し、1 件の失敗で他を止めない。
/// 先頭の `version: 1` だけのブロックは読み飛ばす。
pub fn parse(text: &str) -> Vec<Result<Record, String>> {
    blocks(text)
        .into_iter()
        .filter(|(_, lines)| !(lines.len() == 1 && lines[0].to_ascii_lowercase().starts_with("version:")))
        .map(|(start, lines)| parse_block(&lines).map_err(|e| format!("{start} 行目付近: {e}")))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ldap_ops::Attr;

    fn attr(name: &str, values: &[&str], binary: bool) -> Attr {
        Attr { name: name.into(), values: values.iter().map(|s| s.to_string()).collect(), binary }
    }

    #[test]
    fn depth_handles_escaped_comma() {
        assert_eq!(dn_depth("dc=example,dc=com"), 2);
        assert_eq!(dn_depth("cn=a\\,b,dc=example"), 2);
        assert_eq!(dn_depth(""), 0);
    }

    #[test]
    fn roundtrip_keeps_parents_first_and_binary_and_unicode() {
        let entries = vec![
            EntryData {
                dn: "cn=太郎,dc=example".into(),
                attributes: vec![attr("cn", &["太郎"], false), attr("jpegPhoto", &["AAEC"], true)],
            },
            EntryData { dn: "dc=example".into(), attributes: vec![attr("dc", &["example"], false)] },
        ];
        let text = encode(&entries);
        assert!(text.find("dn: dc=example").unwrap() < text.find("dn:: ").unwrap());
        let recs: Vec<Record> = parse(&text).into_iter().map(|r| r.unwrap()).collect();
        assert_eq!(recs.len(), 2);
        assert_eq!(recs[0].dn, "dc=example");
        assert_eq!(recs[1].dn, "cn=太郎,dc=example");
        assert_eq!(recs[1].attrs[0].1, vec!["太郎".as_bytes().to_vec()]);
        assert_eq!(recs[1].attrs[1].1, vec![vec![0u8, 1, 2]]);
    }

    #[test]
    fn long_values_fold_and_unfold() {
        let long = "x".repeat(300);
        let entries = vec![EntryData {
            dn: "cn=a,dc=example".into(),
            attributes: vec![attr("description", &[&long], false)],
        }];
        let text = encode(&entries);
        assert!(text.lines().all(|l| l.len() <= LINE_MAX));
        let rec = parse(&text).remove(0).unwrap();
        assert_eq!(rec.attrs[0].1[0], long.as_bytes());
    }

    #[test]
    fn errors_are_per_record() {
        let text = "dn: cn=a,dc=x\ncn: a\n\nbogus line\n\ndn: cn=c,dc=x\ncn: c\n";
        let out = parse(text);
        assert_eq!(out.len(), 3);
        assert!(out[0].is_ok());
        assert!(out[1].is_err());
        assert!(out[2].is_ok());
    }
}

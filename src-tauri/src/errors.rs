//! フロントへ返すエラーの書式。文言は持たず、翻訳キーと引数だけを返す。
//! 形式: `ERR:<キー>` の後に、タブ区切りの引数を続ける（例: `ERR:errSave\t<詳細>`）。
//! フロント（src/errors.ts）が `t[キー]` の `{0}` `{1}` を引数で置き換える。
use std::fmt::Display;

/// 翻訳キーと引数からエラー文字列を作る
pub fn err(key: &str, args: &[&dyn Display]) -> String {
    let mut s = format!("ERR:{key}");
    for a in args {
        s.push('\t');
        // 引数の区切りを壊さないよう、タブと改行は空白にする
        s.push_str(&a.to_string().replace(['\t', '\n', '\r'], " "));
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_key_and_args() {
        assert_eq!(err("errNotConnected", &[]), "ERR:errNotConnected");
        let detail = String::from("a\tb");
        assert_eq!(err("errSave", &[&detail]), "ERR:errSave\ta b");
    }
}

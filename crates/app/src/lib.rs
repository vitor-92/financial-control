#[cfg(test)]
mod probe {
    #[test]
    fn encrypts() {
        let dir = std::env::temp_dir().join("sqlite3mc-probe.db");
        let _ = std::fs::remove_file(&dir);
        let key = "11".repeat(32);
        let open = |k: &str| {
            let c = rusqlite::Connection::open(&dir).unwrap();
            c.execute_batch(&format!("PRAGMA cipher='sqlcipher'; PRAGMA legacy=4; PRAGMA key=\"x'{k}'\";")).unwrap();
            c
        };
        open(&key).execute_batch("create table t(a text); insert into t values('segredo-visivel');").unwrap();
        let bytes = std::fs::read(&dir).unwrap();
        assert!(!bytes.windows(15).any(|w| w == b"segredo-visivel"));
        assert_ne!(&bytes[..6], b"SQLite");
        assert_eq!(open(&key).query_row("select a from t", [], |r| r.get::<_, String>(0)).unwrap(), "segredo-visivel");
        assert!(open(&"22".repeat(32)).query_row("select a from t", [], |r| r.get::<_, String>(0)).is_err());
        std::fs::remove_file(&dir).unwrap();
    }
}

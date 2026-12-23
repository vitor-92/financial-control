use std::{env, fs, path::Path};

fn main() {
    let out = env::var("OUT_DIR").expect("OUT_DIR");
    fs::copy("bindgen.rs", Path::new(&out).join("bindgen.rs")).expect("copy bindings");
    println!("cargo:rerun-if-changed=bindgen.rs");
    println!("cargo:rerun-if-changed=build.rs");

    let dir = sqlite3mc_src::source_dir();
    println!("cargo:include={}", dir.display());
    let mut build = cc::Build::new();
    build
        .file(dir.join(sqlite3mc_src::SOURCE_FILE))
        .include(dir)
        .define("SQLITE_CORE", None)
        .define("SQLITE_DEFAULT_FOREIGN_KEYS", "1")
        .define("SQLITE_ENABLE_API_ARMOR", None)
        .define("SQLITE_ENABLE_COLUMN_METADATA", None)
        .define("SQLITE_ENABLE_STAT4", None)
        .define("SQLITE_THREADSAFE", "1")
        // Financial data must never be spilled to a plaintext temporary file.
        .define("SQLITE_TEMP_STORE", "2")
        .define("SQLITE_SECURE_DELETE", None)
        .define("SQLITE_OMIT_LOAD_EXTENSION", None)
        .define("SQLITE_USE_URI", "0")
        .warnings(false);
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        build.define("HAVE_USLEEP", "1");
        println!("cargo:rustc-link-lib=pthread");
        println!("cargo:rustc-link-lib=m");
    }
    build.compile("sqlite3mc");
}

use std::path::PathBuf;
use slidecraft_probe::{
    compile_bundle_session_to_pptx, discover_bundle_slides, discover_system_browser,
    BundleSandboxManager, CompileSessionOptions, SandboxHttpServer,
};

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 2 {
        eprintln!("Usage:");
        eprintln!("  slidecraft detect-browser");
        eprintln!("  slidecraft convert <input.html|.zip|dir> <output.pptx> [--no-ref]");
        std::process::exit(1);
    }

    match args[1].as_str() {
        "detect-browser" => match discover_system_browser(None) {
            Some(info) => println!("Found browser: {} -> {}", info.name, info.path.display()),
            None => {
                eprintln!("No system Chrome/Edge/Chromium browser found.");
                std::process::exit(2);
            }
        },
        "convert" => {
            if args.len() < 4 {
                eprintln!("Usage: slidecraft convert <input> <output.pptx> [--no-ref]");
                std::process::exit(1);
            }
            let input = PathBuf::from(&args[2]);
            let output = PathBuf::from(&args[3]);
            let capture_ref = !args.iter().any(|a| a == "--no-ref");

            let manager = BundleSandboxManager::new();
            let session = match manager.create_from_path(&input) {
                Ok(s) => s,
                Err(e) => {
                    eprintln!("Failed to load input bundle: {e}");
                    std::process::exit(1);
                }
            };
            let server = SandboxHttpServer::start(manager.clone())
                .await
                .expect("Failed to bind local loopback sandbox HTTP server");

            println!(
                "[SlideCraft Rust] Loaded '{}' ({} files, entry={})",
                session.meta.bundle_name,
                session.meta.file_count,
                session.meta.default_entry_html
            );

            let discovery = match discover_bundle_slides(&session, &server, None, None).await {
                Ok(d) => d,
                Err(e) => {
                    eprintln!("Discovery failed: {e}");
                    std::process::exit(1);
                }
            };
            println!(
                "[SlideCraft Rust] Discovered {} slide(s) (mode={:?}, stripped_chrome={})",
                discovery.slides.len(),
                discovery.pagination_mode,
                discovery.stripped_chrome_count
            );

            let opts = CompileSessionOptions {
                capture_reference_screenshot: capture_ref,
                ..Default::default()
            };

            let artifact = match compile_bundle_session_to_pptx(
                &session,
                &discovery.slides,
                &server,
                &opts,
                None,
                |ev| {
                    println!("  [{:>3}%] {}", ev.percent, ev.detail);
                },
            )
            .await
            {
                Ok(a) => a,
                Err(e) => {
                    eprintln!("Compilation failed: {e}");
                    std::process::exit(1);
                }
            };

            if let Some(parent) = output.parent() {
                if !parent.as_os_str().is_empty() {
                    let _ = std::fs::create_dir_all(parent);
                }
            }
            std::fs::write(&output, &artifact.pptx_bytes).expect("Failed to write output .pptx");

            println!(
                "[SlideCraft Rust] Done in {}ms -> {} ({} KB)",
                artifact.elapsed_ms,
                output.display(),
                artifact.pptx_bytes.len() / 1024
            );
            println!(
                "[Audit] valid={} | editable={}% | slides={} | issues={:?}",
                artifact.audit.valid_ooxml_structure,
                artifact.audit.native_editable_char_rate_pct,
                artifact.audit.slide_count,
                artifact.audit.issues
            );
            for s in &artifact.audit.slides {
                println!(
                    "  [S{:02}] {:<28} | bg={:<15} | txt={:<2} | shp={:<2} | tbl={} | cht={} | math={:<2} | svg={} | grp={} | anim={:<2} | morph={}",
                    s.slide_number,
                    s.title.chars().take(24).collect::<String>(),
                    s.background_mode,
                    s.native_text_boxes,
                    s.native_shapes,
                    s.native_tables,
                    s.native_charts,
                    s.native_math_equations,
                    s.vector_svgs,
                    s.composite_groups,
                    s.entrance_animations,
                    s.has_morph_transition
                );
            }
            if !artifact.audit.valid_ooxml_structure {
                std::process::exit(3);
            }
        }
        other => {
            eprintln!("Unknown subcommand: {other}");
            std::process::exit(1);
        }
    }
}

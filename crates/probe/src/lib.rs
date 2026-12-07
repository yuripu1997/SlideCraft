pub mod browser;
pub mod cdp;
pub mod discovery;
pub mod ir_builder;
pub mod pipeline;
pub mod sandbox;

pub use browser::{discover_system_browser, BrowserInfo};
pub use discovery::{
    discover_bundle_slides, BundleDiscoveryResult, DiscoveredSlidePreview, PaginationMode,
};
pub use pipeline::{
    compile_bundle_session_to_pptx, CompileProgressEvent, CompileSessionArtifact,
    CompileSessionOptions, ElementOverrideMode,
};
pub use sandbox::{BundleSandboxManager, BundleSession, SandboxHttpServer};

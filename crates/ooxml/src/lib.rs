pub mod auditor;
pub mod chart;
pub mod compiler;
pub mod drawing;
pub mod media;
pub mod package_skeleton;
pub mod table;
pub mod timing;

pub use auditor::{audit_compiled_pptx, DeckAuditReport, SlideAuditReport};
pub use compiler::{compile_deck_to_pptx, CompileOptions, OoxmlError};

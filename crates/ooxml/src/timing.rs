use std::collections::HashSet;
use slidecraft_ir::{AnimationDirection, AnimationEffect, AnimationStepIR, SlideTransitionType};

pub struct ResolvedAnimationTarget<'a> {
    pub spid: u32,
    pub step: &'a AnimationStepIR,
}

pub fn build_slide_transition_xml(transition: SlideTransitionType) -> Option<String> {
    match transition {
        SlideTransitionType::None => None,
        SlideTransitionType::Morph => Some(concat!(
            r#"<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">"#,
            r#"<mc:Choice xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main" Requires="p159">"#,
            r#"<p:transition spd="med" p14:dur="900" xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main">"#,
            r#"<p159:morph option="byObject"/>"#,
            r#"</p:transition>"#,
            r#"</mc:Choice>"#,
            r#"<mc:Fallback><p:transition spd="med"><p:fade/></p:transition></mc:Fallback>"#,
            r#"</mc:AlternateContent>"#,
        ).to_string()),
        SlideTransitionType::Fade => Some(r#"<p:transition spd="med"><p:fade/></p:transition>"#.to_string()),
        SlideTransitionType::Push => Some(r#"<p:transition spd="med"><p:push dir="l"/></p:transition>"#.to_string()),
    }
}

/// Compiles CSS entrance animations into PowerPoint auto-play `<p:timing>` XML
/// (automatically fires on slide entry via `<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>`).
pub fn build_slide_timing_xml(targets: &[ResolvedAnimationTarget<'_>]) -> Option<String> {
    let mut unique: Vec<&ResolvedAnimationTarget<'_>> = Vec::new();
    let mut seen = HashSet::new();
    for t in targets {
        if t.spid > 0 && seen.insert(t.spid) {
            unique.push(t);
        }
    }
    if unique.is_empty() {
        return None;
    }

    let mut ctn_id: u32 = 2; // 1 = tmRoot, 2 = mainSeq
    let mut next_id = || {
        ctn_id += 1;
        ctn_id
    };

    let click_group_id = next_id(); // 3
    let wave_wrapper_id = next_id(); // 4
    let mut effect_nodes = String::new();
    let mut bld_list = String::new();

    for item in unique {
        let spid = item.spid;
        let step = item.step;
        let dur = if step.duration_ms == 0 {
            600
        } else {
            step.duration_ms.clamp(180, 3500)
        };
        let delay = step.delay_ms.min(2600);

        let preset_container_id = next_id();
        let set_bhvr_id = next_id();

        let mut behaviors = format!(
            r#"<p:set><p:cBhvr><p:cTn id="{set_bhvr_id}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>"#
        );

        let (preset_id, preset_subtype) = match step.effect {
            AnimationEffect::Fly => {
                let dir = step.direction.unwrap_or(AnimationDirection::FromBottom);
                let (pid, psub, attr, start_f, end_f) = match dir {
                    AnimationDirection::FromBottom => (42, 4, "ppt_y", "#ppt_y+0.04", "#ppt_y"),
                    AnimationDirection::FromTop => (42, 1, "ppt_y", "#ppt_y-0.04", "#ppt_y"),
                    AnimationDirection::FromLeft => (2, 8, "ppt_x", "#ppt_x-0.06", "#ppt_x"),
                    AnimationDirection::FromRight => (2, 2, "ppt_x", "#ppt_x+0.06", "#ppt_x"),
                };
                let fade_id = next_id();
                let move_id = next_id();
                behaviors.push_str(&format!(
                    r#"<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="{fade_id}" dur="{dur}" fill="hold"/><p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl></p:cBhvr></p:animEffect>"#
                ));
                behaviors.push_str(&format!(
                    r#"<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="{move_id}" dur="{dur}" decel="50000" fill="hold"/><p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl><p:attrNameLst><p:attrName>{attr}</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:strVal val="{start_f}"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="{end_f}"/></p:val></p:tav></p:tavLst></p:anim>"#
                ));
                (pid, psub)
            }
            AnimationEffect::Zoom => {
                let fade_id = next_id();
                let scale_id = next_id();
                behaviors.push_str(&format!(
                    r#"<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="{fade_id}" dur="{dur}" fill="hold"/><p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl></p:cBhvr></p:animEffect>"#
                ));
                behaviors.push_str(&format!(
                    r#"<p:animScale><p:cBhvr><p:cTn id="{scale_id}" dur="{dur}" decel="50000" fill="hold"/><p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl></p:cBhvr><p:from x="85000" y="85000"/><p:to x="100000" y="100000"/></p:animScale>"#
                ));
                (53, 16)
            }
            AnimationEffect::Wipe => {
                let dir = step.direction.unwrap_or(AnimationDirection::FromLeft);
                let (filter, psub) = match dir {
                    AnimationDirection::FromBottom => ("wipe(up)", 4),
                    AnimationDirection::FromTop => ("wipe(down)", 1),
                    AnimationDirection::FromRight => ("wipe(left)", 2),
                    AnimationDirection::FromLeft => ("wipe(right)", 8),
                };
                let wipe_id = next_id();
                behaviors.push_str(&format!(
                    r#"<p:animEffect transition="in" filter="{filter}"><p:cBhvr><p:cTn id="{wipe_id}" dur="{dur}" fill="hold"/><p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl></p:cBhvr></p:animEffect>"#
                ));
                (22, psub)
            }
            AnimationEffect::Fade => {
                let fade_id = next_id();
                behaviors.push_str(&format!(
                    r#"<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="{fade_id}" dur="{dur}" fill="hold"/><p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl></p:cBhvr></p:animEffect>"#
                ));
                (10, 0)
            }
        };

        effect_nodes.push_str(&format!(
            r#"<p:par><p:cTn id="{preset_container_id}" presetID="{preset_id}" presetClass="entr" presetSubtype="{preset_subtype}" fill="hold" grpId="0" nodeType="withEffect"><p:stCondLst><p:cond delay="{delay}"/></p:stCondLst><p:childTnLst>{behaviors}</p:childTnLst></p:cTn></p:par>"#
        ));
        bld_list.push_str(&format!(r#"<p:bldP spid="{spid}" grpId="0" animBg="1"/>"#));
    }

    Some(format!(
        r#"<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst><p:par><p:cTn id="{click_group_id}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst><p:childTnLst><p:par><p:cTn id="{wave_wrapper_id}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>{effect_nodes}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst><p:bldLst>{bld_list}</p:bldLst></p:timing>"#
    ))
}

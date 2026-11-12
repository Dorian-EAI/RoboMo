"""Tests for natural language intent parsing."""

import pytest

from robomotion.intent_parser import (
    list_template_keywords,
    parse_intent,
    suggest_template,
)


class TestParseIntent:
    def test_empty_prompt(self):
        result = parse_intent("")
        assert result.confidence == 0.0
        assert result.template_hint is None

    def test_whitespace_prompt(self):
        result = parse_intent("   ")
        assert result.confidence == 0.0

    def test_wave_chinese(self):
        result = parse_intent("让机械臂挥手打招呼")
        assert result.template_hint == "wave"
        assert result.confidence > 0.0
        assert result.intent.action == "wave"

    def test_wave_english(self):
        result = parse_intent("make the robot wave hello")
        assert result.template_hint == "wave"
        assert result.intent.action == "wave"

    def test_arm_lift_chinese(self):
        result = parse_intent("抬臂展示，举起来")
        assert result.template_hint == "arm_lift"

    def test_arm_lift_english(self):
        result = parse_intent("lift the arm up")
        assert result.template_hint == "arm_lift"

    def test_turntable_chinese(self):
        result = parse_intent("来一个360度旋转展示")
        assert result.template_hint == "turntable"

    def test_turntable_english(self):
        result = parse_intent("do a full 360 turntable rotation")
        assert result.template_hint == "turntable"

    def test_swing_chinese(self):
        result = parse_intent("让机械臂来回摆动")
        assert result.template_hint == "swing"

    def test_joint_showcase_chinese(self):
        result = parse_intent("逐个展示关节活动")
        assert result.template_hint == "joint_showcase"

    def test_duration_seconds_chinese(self):
        result = parse_intent("挥手5秒钟")
        assert result.duration_hint == 5.0

    def test_duration_seconds_english(self):
        result = parse_intent("wave for 3 seconds")
        assert result.duration_hint == 3.0

    def test_duration_minutes_chinese(self):
        result = parse_intent("转台旋转1分钟")
        assert result.duration_hint == 60.0

    def test_default_duration(self):
        result = parse_intent("挥手", default_duration=5.0)
        assert result.duration_hint == 5.0

    def test_style_orbit_chinese(self):
        result = parse_intent("环绕视角挥手")
        assert result.style_hint == "orbit"

    def test_style_static_english(self):
        result = parse_intent("static camera wave")
        assert result.style_hint == "static"

    def test_focal_length_mm(self):
        result = parse_intent("用85mm镜头挥手")
        assert "focal_length_mm=85.0" in result.intent.constraints

    def test_wide_angle_keyword(self):
        result = parse_intent("广角镜头下挥手")
        assert any("focal_length" in c for c in result.intent.constraints)

    def test_language_detection_chinese(self):
        result = parse_intent("机械臂挥手打招呼")
        assert result.intent.language == "zh-CN"

    def test_language_detection_english(self):
        result = parse_intent("make the robot wave hello")
        assert result.intent.language == "en"

    def test_language_override(self):
        result = parse_intent("hello wave", language="zh-CN")
        assert result.intent.language == "zh-CN"

    def test_confidence_range(self):
        result = parse_intent("挥手3秒钟环绕视角")
        assert 0.0 <= result.confidence <= 1.0

    def test_matched_keywords(self):
        result = parse_intent("挥手3秒")
        assert len(result.matched_keywords) > 0
        assert any("template" in k for k in result.matched_keywords)
        assert any("duration" in k for k in result.matched_keywords)

    def test_intent_has_prompt(self):
        prompt = "让机械臂挥手打招呼"
        result = parse_intent(prompt)
        assert result.intent.prompt == prompt


class TestSuggestTemplate:
    def test_wave(self):
        assert suggest_template("挥手") == "wave"

    def test_lift(self):
        assert suggest_template("抬臂") == "arm_lift"

    def test_no_match(self):
        assert suggest_template("随便做点什么") is None


class TestListTemplateKeywords:
    def test_returns_all_templates(self):
        keywords = list_template_keywords()
        assert "wave" in keywords
        assert "arm_lift" in keywords
        assert "turntable" in keywords
        assert "swing" in keywords
        assert "joint_showcase" in keywords

    def test_each_has_keywords(self):
        keywords = list_template_keywords()
        for name, kw_list in keywords.items():
            assert len(kw_list) > 0, f"{name} has no keywords"

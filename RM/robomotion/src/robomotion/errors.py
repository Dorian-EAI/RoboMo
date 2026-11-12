"""Typed application errors used across pipeline stages."""


class RoboMotionError(Exception):
    """Base error for recoverable pipeline failures."""


class InputValidationError(RoboMotionError):
    """The supplied asset or intent is malformed or unsupported."""


class PlanningError(RoboMotionError):
    """A requested motion or camera track cannot be resolved safely."""


class CompilationError(RoboMotionError):
    """SceneSpec could not be compiled to a target representation."""


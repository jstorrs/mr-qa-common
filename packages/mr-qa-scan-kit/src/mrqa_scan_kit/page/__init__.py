"""What the two browser pages' Python workers share.

The page hands Python bytes and takes values or strict JSON back. Nothing here
reads a file or needs more than the standard library, so it runs under Pyodide.
Import each name from the module that defines it.
"""

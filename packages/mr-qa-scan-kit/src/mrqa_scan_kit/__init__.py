"""DICOM import, NIfTI decoding and file handling shared by fmri-qa and acr-mr-qa.

Nothing is imported here, so a browser page can use the modules that need only
the standard library without loading the ones that start a process or read a
file. Import each name from the module that defines it.
"""

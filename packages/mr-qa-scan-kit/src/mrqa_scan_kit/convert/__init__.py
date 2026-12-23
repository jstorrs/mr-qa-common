"""DICOM -> NIfTI import: getting data in, in the form the analyses need.

`flags` holds the dcm2niix options that keep a converted series measurable,
`naming` the readable, sortable file name each series gets, and `filing` applies
that name to a list of filenames and their sidecars. All three are pure, so a
converter elsewhere (a browser's) can follow the same rules. `runner` finds and
runs the native binary, and `session` is the whole import: convert into a
staging directory, name the results, move them into place.

**Why this converts rather than reads.** Reading DICOM directly would mean
owning an unbounded amount of vendor handling: Siemens mosaics and CSA headers,
GE private tags and compressed protocol blocks, Philips scaling with two rescale
conventions, enhanced multi-frame against classic, and grouping frames into
volumes across echoes, coils and dynamics. dcm2niix does that for every vendor
and keeps up as scanners change.

Nothing is imported here, so `filing` can be imported in a browser without
pulling in `session` and `runner`, which start a process.
"""

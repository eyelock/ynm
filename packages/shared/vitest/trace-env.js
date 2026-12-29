/**
 * Setup file run before every test file. A shell that is already inside a trace (a ynh session is)
 * sets TRACEPARENT and TRACESTATE, which every span and child process in a test would inherit.
 * Deleted, not set empty: a test may read an empty value as present. A test that wants a trace
 * passes its own env or carrier.
 */
delete process.env.TRACEPARENT;
delete process.env.TRACESTATE;

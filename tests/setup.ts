/**
 * @file Provide a common preload for the Bun test suite.
 *
 * bunfig.toml loads this module before every run. It deliberately installs
 * no global mocks so each test controls its own clock and storage adapters.
 */

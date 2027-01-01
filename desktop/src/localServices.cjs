'use strict'

// What SWARM's page may reach on this computer, by name: swarm://local/<service>. The list is made in main.cjs and is
// all there is. The page asks its own address (`/?local=<service>`, connection.cjs), and gets a place on this computer
// that opens to it alone, under a word made anew each time the app starts. It never names a host, a port, a path or a
// password, and nothing here can be pointed at anything else.
//
// The names are no addresses. Typed into the address bar, swarm://local/signaling is a member's site named "local".

class LocalServices {
  /** `services` is { name: { offer({ isPrivate }), take?(body, { isPrivate }) } }. An offer is what the page is told, or null when there is none now. */
  constructor(services) {
    this.services = new Map(Object.entries(services).filter(([, service]) => service))
  }

  /** The offer of that service, or null: also for a name that is not on the list. */
  async offer(name, { isPrivate = false } = {}) {
    return (await this.services.get(name)?.offer({ isPrivate })) ?? null
  }

  /** What the page says to a service that takes anything (nodeAccount.cjs), and its answer, or null. */
  async take(name, body, { isPrivate = false } = {}) {
    return (await this.services.get(name)?.take?.(body, { isPrivate })) ?? null
  }
}

module.exports = { LocalServices }

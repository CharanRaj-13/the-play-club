import { clientsClaim } from 'workbox-core'
import { cleanupOutdatedCaches, matchPrecache, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { NetworkFirst } from 'workbox-strategies'

precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()
clientsClaim()

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting()
})

const navigationHandler = new NetworkFirst({
  cacheName: 'play-club-navigation',
  networkTimeoutSeconds: 3,
  plugins: [
    {
      async handlerDidError() {
        return (await matchPrecache('/offline.html')) || Response.error()
      },
    },
  ],
})

registerRoute(
  new NavigationRoute(navigationHandler, {
    denylist: [/^\/api(?:\/|$)/],
  }),
)

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { ThemeProvider } from './ThemeProvider.jsx'
import { ToastProvider } from '../components/ui/ToastProvider.jsx'
import { AppShell } from '../components/layout/AppShell.jsx'
import { DashboardPage } from '../features/dashboard/DashboardPage.jsx'
import { CatalogPage } from '../features/catalog/CatalogPage.jsx'
import { InventoryPage } from '../features/inventory/InventoryPage.jsx'
import { ReservationsPage } from '../features/reservations/ReservationsPage.jsx'
import { StatusPage } from '../features/status/StatusPage.jsx'
import { NotFoundPage, RouteErrorPage } from '../features/errors/ErrorPages.jsx'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      // Inutile d'insister sur un service arrêté : l'erreur s'affiche tout de suite.
      retry: (failureCount, error) => !error?.isUnavailable && error?.status !== 404 && failureCount < 2,
    },
  },
})

const router = createBrowserRouter([
  {
    element: <AppShell />,
    children: [
      {
        errorElement: <RouteErrorPage />,
        children: [
          { index: true, element: <DashboardPage /> },
          { path: 'catalogue', element: <CatalogPage /> },
          { path: 'stock', element: <InventoryPage /> },
          { path: 'reservations', element: <ReservationsPage /> },
          { path: 'services', element: <StatusPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
])

export function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </QueryClientProvider>
    </ThemeProvider>
  )
}

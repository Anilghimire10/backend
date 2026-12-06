# POS System – Codex Development Instructions

## 1. Project Objective

Build a modern, international, multi-business Point of Sale (POS) platform.

Initially support Nepal and Japan, with architecture ready for worldwide expansion.

Business types should support restaurant-first workflows while allowing future retail and other business types.

## 2. Technology

- Next
- Vite
- Tailwind CSS
- React Router
- Lucide React
- Recharts
- Use reusable components and feature-based architecture.

## 3. Mandatory Design Consistency

Every page MUST follow the same design system.

Before creating a new component, check whether an existing reusable component can be extended.

Never create a different sidebar, header, button style, card style, or table style for individual pages without a valid reason.

Maintain consistent:

- Colors
- Typography
- Spacing
- Border radius
- Shadows
- Icons
- Input fields
- Buttons
- Tables
- Modals
- Dropdowns
- Navigation

## 4. Layout Architecture

Maintain three separate application layouts:

1. POS Terminal
2. Business Admin Dashboard
3. Platform Super Admin

Each layout should have its own navigation but share the global design system.

## 5. Component Architecture

Create reusable components for:

- Sidebar
- Header
- PageHeader
- StatCard
- DataTable
- SearchInput
- FilterDropdown
- DateRangePicker
- Modal
- ConfirmationDialog
- FormInput
- SelectInput
- StatusBadge
- Pagination
- EmptyState
- LoadingState
- NotificationPanel

Do not duplicate components across pages.

## 6. UI/UX Standards

- Prioritize usability and speed.
- Minimize unnecessary clicks.
- Use clear navigation.
- Use consistent spacing.
- Provide loading, empty and error states.
- Include confirmation dialogs for destructive actions.
- Use responsive layouts.
- Make POS buttons touch-friendly.
- Ensure forms have proper validation.
- Avoid unnecessary animations.
- Use accessible labels and keyboard navigation.

## 7. POS Workflow

The POS must support:

- Product selection
- Category filtering
- Search
- Cart management
- Product modifiers
- Discounts
- Dine-in
- Takeaway
- Delivery
- Table management
- Checkout
- Multiple payment methods
- Split payments
- Receipt preview

## 8. Internationalization

- Support English, Japanese and Nepali.
- Never hardcode translated text directly into components.
- Use translation files.
- Support worldwide currencies.
- Use configurable currency formatting.
- Support country-specific tax configuration.
- Support configurable date and number formats.
- Keep timezone handling configurable.

## 9. Development Rules

- Use reusable components.
- Keep components small and maintainable.
- Separate UI from business logic.
- Use mock data initially.
- Do not implement unnecessary backend APIs.
- Keep API integration possible for future development.
- Do not use hardcoded data directly inside large page components.
- Keep mock data in dedicated files.
- Avoid unnecessary dependencies.

## 10. Development Workflow

Before implementing a feature:

1. Read the relevant documentation.
2. Inspect the existing project structure.
3. Review existing reusable components.
4. Follow the existing design system.
5. Implement the feature.
6. Check responsiveness.
7. Check interactions.
8. Run the build and fix errors.

## 11. Important Restrictions

- Never redesign existing layouts without approval.
- Never introduce a new design language for an individual page.
- Never duplicate existing components.
- Never remove working functionality while implementing new features.
- Never replace real existing functionality with static placeholders.

## 12. Completion Criteria

A feature is complete only when:

- The UI is implemented.
- All visible buttons have meaningful actions.
- Forms work with validation.
- Filters and search work.
- Mock data is realistic.
- Loading, empty and error states exist where appropriate.
- The page follows the established design system.
- The application builds successfully.

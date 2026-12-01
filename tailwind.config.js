/** @type {import('tailwindcss').Config} */
export default {
    content: ['./app/**/*.{js,ts,jsx,tsx,mdx}', './src/**/*.{js,ts,jsx,tsx,mdx}'],
    theme: {
        extend: {
            colors: {
                border: 'rgb(var(--tw-border) / <alpha-value>)',
                input: 'rgb(var(--tw-input) / <alpha-value>)',
                ring: 'rgb(var(--tw-ring) / <alpha-value>)',
                background: 'rgb(var(--tw-background) / <alpha-value>)',
                foreground: 'rgb(var(--tw-foreground) / <alpha-value>)',
                primary: { DEFAULT: 'rgb(var(--tw-primary) / <alpha-value>)', foreground: 'rgb(var(--tw-primary-foreground) / <alpha-value>)' },
                secondary: { DEFAULT: 'rgb(var(--tw-secondary) / <alpha-value>)', foreground: 'rgb(var(--tw-secondary-foreground) / <alpha-value>)' },
                destructive: { DEFAULT: 'rgb(var(--tw-destructive) / <alpha-value>)', foreground: 'rgb(var(--tw-destructive-foreground) / <alpha-value>)' },
                warning: { DEFAULT: 'rgb(var(--tw-warning) / <alpha-value>)', foreground: 'rgb(var(--tw-warning-foreground) / <alpha-value>)' },
                muted: { DEFAULT: 'rgb(var(--tw-muted) / <alpha-value>)', foreground: 'rgb(var(--tw-muted-foreground) / <alpha-value>)' },
                accent: { DEFAULT: 'rgb(var(--tw-accent) / <alpha-value>)', foreground: 'rgb(var(--tw-accent-foreground) / <alpha-value>)' },
                popover: { DEFAULT: 'rgb(var(--tw-popover) / <alpha-value>)', foreground: 'rgb(var(--tw-popover-foreground) / <alpha-value>)' },
                card: { DEFAULT: 'rgb(var(--tw-card) / <alpha-value>)', foreground: 'rgb(var(--tw-card-foreground) / <alpha-value>)' },
                hover: 'rgb(var(--tw-hover) / <alpha-value>)',
                sidebar: {
                    DEFAULT: 'rgb(var(--tw-sidebar-background) / <alpha-value>)',
                    foreground: 'rgb(var(--tw-sidebar-foreground) / <alpha-value>)',
                    primary: 'rgb(var(--tw-sidebar-primary) / <alpha-value>)',
                    'primary-foreground': 'rgb(var(--tw-sidebar-primary-foreground) / <alpha-value>)',
                    accent: 'rgb(var(--tw-sidebar-accent) / <alpha-value>)',
                    'accent-foreground': 'rgb(var(--tw-sidebar-accent-foreground) / <alpha-value>)',
                    border: 'rgb(var(--tw-sidebar-border) / <alpha-value>)',
                    ring: 'rgb(var(--tw-sidebar-ring) / <alpha-value>)',
                },
            },
            borderRadius: {
                lg: 'var(--radius)',
                md: 'calc(var(--radius) - 2px)',
                sm: 'calc(var(--radius) - 4px)',
            },
            fontFamily: {
                sans: ['Inter'],
            },
        },
    },
    plugins: [],
};

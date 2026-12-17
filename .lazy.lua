return {
	{ import = "lazyvim.plugins.extras.lang.astro" },
	{
		"stevearc/conform.nvim",
		opts = {
			formatters_by_ft = {
				astro = { "oxfmt" },
				javascript = { "oxfmt" },
				typescript = { "oxfmt" },
				json = { "oxfmt" },
				jsonc = { "oxfmt" },
				markdown = { "oxfmt" },
			},
		},
	},
}

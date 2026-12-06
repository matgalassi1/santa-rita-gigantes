#!/bin/sh
# Gera demo/demo.js (a demonstração que roda no navegador) a partir do código da API e das migrações.
# Rodar na raiz do repositório depois de mudar a API, o SQL ou os dados de exemplo:  sh supabase/local/build-demo.sh
set -e
npx --yes esbuild@0.25 supabase/local/demo-navegador.ts --bundle --format=esm --platform=browser --target=es2022 \
  --loader:.sql=text --external:'npm:*' --external:'jsr:*' --outfile=demo/demo.js

# Fluxo 3.0 — controle financeiro pessoal
Aplicação web estática, responsiva e instalável (PWA). HTML, CSS e JavaScript puro; sem servidor, build, CDN ou API obrigatória.

## Atualizar um repositório GitHub
1. Abra a versão anterior do Fluxo e exporte um backup JSON pela aba de configurações. Guarde-o **fora do GitHub**.
2. Extraia o ZIP. Envie os arquivos e pastas **de dentro do ZIP** à raiz do repositório (não o ZIP e nem uma pasta "fluxo" envolvendo tudo). Confirme a substituição de index.html, sw.js e manifest.webmanifest. As antigas css/style.css e js/app.js podem ser substituídas/removidas conforme este pacote: o novo CSS é css/styles.css.
3. Em Settings > Pages, escolha Deploy from a branch > main > /(root), Save, se ainda não estiver configurado.
4. Aguarde o deploy. Abra o endereço que já utilizava. Se a versão antiga aparecer, recarregue, feche e reabra o app. A primeira abertura exige conexão.
5. No iPhone: Safari > Compartilhar > Adicionar à Tela de Início.
6. O Fluxo migra registros legados do mesmo navegador/origem quando possível. Se eles não aparecerem (outro domínio, navegador ou dispositivo), use Configurações > Importar backup.

## Arquivos
- index.html: interface, navegação e formulário.
- css/styles.css: responsividade e três temas.
- js/core.js: domínio financeiro, cálculos em centavos, recorrências, validação e projeção.
- js/storage.js: IndexedDB, migração do localStorage legado e fallback.
- js/icons.js: ícones vetoriais locais.
- js/app.js: telas, eventos, formulários e exportações.
- icons/: ícones e padrão visual.
- manifest.webmanifest e sw.js: instalação e cache offline. Ao atualizar o código futuramente, altere VERSION em sw.js.
- tests/: testes automatizados (opcionais; não exigem instalação de bibliotecas). Execute: node --test tests/*.test.cjs.

## Uso
- Cadastre receitas/despesas manualmente ou como recorrências. Ao gerar parcelas de um empréstimo, não cadastre novamente as mesmas parcelas manualmente.
- Confirme cada pagamento e recebimento na lista. O saldo previsto considera todos os registros; o caixa realizado considera apenas os confirmados.
- Registre uma dívida sem acordo em Dívidas para renegociar; ela não cria despesas mensais.
- A projeção usa somente contas e regras cadastradas. Não transfere reservas automaticamente. Metas são acompanhadas manualmente.
- Valores restantes de empréstimos representam a soma das parcelas programadas, não o saldo exato para quitação antecipada.
- O aplicativo inicia sem dados pessoais. Não publique nenhum backup, comprovante ou dado financeiro no GitHub.

## Privacidade e limitações
O armazenamento é local por navegador/origem. Não há sincronização de nuvem, conta de usuário, criptografia própria nem notificação push. O IndexedDB poderá ser apagado quando o usuário limpar dados do navegador, por isso exporte backups. Na tela inicial do iPhone alguns dados podem ficar isolados do Safari; se necessário, importe o backup na instalação.

O funcionamento offline depende de carregamento inicial e instalação bem-sucedida do service worker; o sistema operacional pode limpar o cache. Para sincronização real é necessário um serviço de autenticação e banco de dados configurado de forma segura.

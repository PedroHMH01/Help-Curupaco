# Help Gojo Updater

Aplicativo de bandeja para Windows que verifica a branch `main` do repositório público `PedroHMH01/Help-Curupaco` ao iniciar a sessão do Windows. Também permite iniciar uma verificação pelo menu da bandeja.

## Comportamento

- Na primeira execução, instala a si próprio em `%LOCALAPPDATA%\Programs\Help Gojo Updater` e registra o início automático para o usuário atual; não requer privilégios de administrador.
- Sincroniza o conteúdo do repositório em `Documentos\Help Gojo`, criando a pasta se necessário.
- Obtém o commit atual e baixa um arquivo ZIP público do GitHub somente quando há uma atualização.
- O menu da bandeja pode abrir `chrome://extensions/` no Google Chrome; a instalação da extensão continua manual, usando **Modo do desenvolvedor > Carregar sem compactação** e selecionando `Documentos\Help Gojo`.
- Não copia `.git` nem precisa de uma chave ou token do GitHub.
- Mantém arquivos locais que não pertencem ao repositório. Também preserva um arquivo sincronizado se detectar que ele foi alterado localmente desde a sincronização anterior.
- Na primeira sincronização, arquivos com o mesmo caminho do repositório são substituídos; arquivos extras são mantidos. Faça backup de edições existentes antes da primeira execução.
- Salva o estado de sincronização em `%LOCALAPPDATA%\HelpGojoUpdater`, separado da pasta do projeto.
- O arquivo `HelpGojo.ico` é usado como ícone do executável e da bandeja; os arquivos PNG da extensão são derivados dele.

## Compilar

Em um Windows com o .NET Framework 4.8:

```powershell
.\Updater\build.ps1
```

O executável será criado em `dist\HelpGojo-Updater.exe`. Execute-o para instalar e iniciar o atualizador. Para remover o início automático, exclua o valor `HelpGojoUpdater` em `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` e remova `%LOCALAPPDATA%\Programs\Help Gojo Updater`.

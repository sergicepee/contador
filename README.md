# El contador del LAB

Aplicación Next.js exclusivamente móvil, preparada para Vercel con salas compartidas y sincronización en tiempo real mediante Supabase. La interfaz usa modo oscuro, muestra el Top 3 global y una clasificación seleccionable. Las bebidas son Cubatas, Chupitos, Cervezas y Vinos.

## Configuración (una vez)
1. Crea un proyecto gratuito en https://supabase.com.
2. En Supabase abre **SQL Editor**, pega el contenido de `supabase.sql` y ejecútalo. El script añade las columnas de Vinos y vómitos, crea el álbum compartido y configura el bucket para guardar fotos, sin borrar los contadores anteriores.
3. En **Project Settings → API** copia Project URL y la clave `anon`/publishable.
4. En Vercel importa este proyecto y añade estas variables de entorno:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
5. Despliega. Para probar en local: `npm install`, copia `.env.example` a `.env.local`, rellena las variables y ejecuta `npm run dev`.

## Uso
Una persona escribe su nombre y crea una sala. Después puede copiar el código para compartirlo. El resto entra con ese código y su nombre. La sala y la identidad se recuerdan en ese navegador, por lo que se reanuda al volver a abrir la aplicación; al salir usando el botón **Salir de la sala**, se borra la sesión recordada. Cada participante puede salir y el creador puede expulsar a otras personas o editar sus cantidades desde la clasificación. La edición administrativa actualiza los contadores directamente, sin pedir fotos. Al sumar una bebida o registrar un vómito aparece durante 30 segundos la opción de hacer una foto; si no se hace, el contador se conserva y el aviso desaparece. Las fotos se guardan en el álbum de su sala. Al abrir o volver a la app, las fotos nuevas de otros participantes aparecen en un carrusel: se puede deslizar entre ellas, sacar otra foto (sin sumar al contador) o cancelar y entrar. Los puntos se calculan como cubata 5, chupito 3, vino 2, cerveza 1 y cada vómito resta 10 puntos sin cambiar las unidades.

## Nota de seguridad
Las políticas SQL son deliberadamente abiertas para que la demo funcione sin registro. Cualquier visitante que conozca la URL y el código puede consultar/modificar registros o expulsar participantes; la identificación del creador solo controla qué botones aparecen en la interfaz y no es una autorización segura en la base de datos. El bucket del álbum es público: cualquiera que consiga el enlace directo de una foto puede verla. No guardes imágenes sensibles. Para producción, añade autenticación y políticas RLS por usuario/sala.

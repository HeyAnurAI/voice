# A phone number

Answers calls to a Twilio number: it greets the caller, hears them, and says back what your agent
answers. Talking over it stops it, and "goodbye" hangs up.

- [`server.js`](server.js): `twilioCalls()` behind two addresses, `POST /call` and a WebSocket
  at `/sound`.

## Run it

You need a Twilio account that has been upgraded, with a number of its own. A trial account can't
do this: Twilio blocks `<Stream>`, a call's live sound, on trials, and says "This is a test call from
Twilio" instead.

1. `npm install --ignore-scripts`
2. Give port 8080 an address Twilio can reach over https, through your host or a tunnel.
3. In Twilio, set your number's incoming calls to `https://<that address>/call`, with `POST`.
4. Start it with that address and your account's Auth Token, which it checks each request with:

   ```sh
   PUBLIC_HOST=<that address, without https://> TWILIO_AUTH_TOKEN=<your token> npm start
   ```

5. Call the number.

The caller's sound goes through Twilio, as every call to the number does. The models run on your
computer. Anyone who has the number can talk to the agent, so give it nothing to do that a
stranger shouldn't.

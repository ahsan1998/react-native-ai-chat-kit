// Example Expo screen. Copy into an Expo app (SDK 52+) and install:
//   npx expo install @react-native-async-storage/async-storage @react-native-community/netinfo
import React, { useState } from 'react';
import { FlatList, Pressable, Text, TextInput, View } from 'react-native';
import { fetch as expoFetch } from 'expo/fetch';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { createOpenAICompatibleProvider, useChat, type ChatEngineOptions } from 'react-native-ai-chat-kit';

// Point this at your own backend proxy. Never put a provider API key inside the app bundle.
const options: ChatEngineOptions = {
  provider: createOpenAICompatibleProvider({
    baseUrl: 'https://your-backend.example.com/ai/v1',
    model: 'gpt-4o-mini',
    fetch: expoFetch as any,
  }),
  systemPrompt: 'You help customers book home repair visits. Keep answers short.',
  storage: AsyncStorage,
  connectivity: {
    isOnline: async () => (await NetInfo.fetch()).isConnected ?? false,
    subscribe: (listener) => NetInfo.addEventListener((s) => listener(!!s.isConnected)),
  },
  tools: [
    {
      name: 'find_slots',
      description: 'Find open appointment slots for a service on a given date',
      parameters: {
        type: 'object',
        properties: {
          service: { type: 'string', description: 'e.g. plumbing, electrical' },
          date: { type: 'string', description: 'YYYY-MM-DD' },
        },
        required: ['service', 'date'],
      },
      execute: async ({ service, date }: { service: string; date: string }) => {
        // Call your real API here.
        return { service, date, slots: ['09:00', '13:30', '16:00'] };
      },
    },
  ],
};

export default function ChatScreen() {
  const chat = useChat(options);
  const [draft, setDraft] = useState('');

  return (
    <View style={{ flex: 1, padding: 16 }}>
      {!chat.isOnline && (
        <Text style={{ color: '#a15c00', marginBottom: 8 }}>
          You're offline. Messages will be sent when you reconnect.
        </Text>
      )}

      <FlatList
        data={chat.visibleMessages}
        keyExtractor={(m) => m.id}
        renderItem={({ item }) => (
          <View style={{ alignSelf: item.role === 'user' ? 'flex-end' : 'flex-start', marginVertical: 4, maxWidth: '85%' }}>
            <Text>{item.content}</Text>
            {item.status === 'queued' && <Text style={{ fontSize: 11, color: '#888' }}>Waiting for connection</Text>}
            {item.status === 'error' && (
              <Pressable onPress={() => chat.retry(item.id)}>
                <Text style={{ fontSize: 11, color: 'crimson' }}>Failed. Tap to retry</Text>
              </Pressable>
            )}
          </View>
        )}
      />

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder="Ask something"
          style={{ flex: 1, borderWidth: 1, borderColor: '#ddd', borderRadius: 8, padding: 10 }}
        />
        {chat.isStreaming ? (
          <Pressable onPress={chat.stop}><Text>Stop</Text></Pressable>
        ) : (
          <Pressable
            onPress={() => {
              chat.send(draft);
              setDraft('');
            }}
          >
            <Text>Send</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}
